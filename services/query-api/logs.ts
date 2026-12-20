// Logs: search, a histogram by level, facet counts, and live tail.
import type { ClickHouseClient } from '@clickhouse/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { fail, problems } from './errors.ts'

const HOUR = 3_600_000
const MAX_HOURS = 24 * 15
const time = z.iso.datetime({ offset: true }).transform((t) => Date.parse(t))
const repeated = <T extends z.ZodType>(item: T) => z.union([item.transform((v) => [v]), z.array(item)])
const LEVEL = z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'unknown'])

const filters = z
  .object({
    from: time.optional(),
    to: time.optional(),
    service: repeated(z.string().max(256)).optional(),
    level: repeated(LEVEL).optional(),
    // Words to find in the message, case-insensitive.
    q: z.string().max(500).optional(),
    // "key:value" on log or resource attributes. Repeat to add conditions.
    where: repeated(z.string().max(1024).regex(/^[^:]+:/, 'must look like key:value')).pipe(z.array(z.string()).max(10)).optional(),
    trace_id: z.string().regex(/^[0-9a-fA-F]{32}$/).optional(),
    span_id: z.string().regex(/^[0-9a-fA-F]{16}$/).optional(),
  })
  .transform((f) => {
    const to = f.to ?? Date.now()
    // A trace id pins the search to one request: look across the whole retention window.
    const from = f.from ?? (f.trace_id ? to - MAX_HOURS * HOUR : to - HOUR)
    return { ...f, from, to }
  })
  .refine((f) => f.from < f.to, { path: ['from'], message: 'must be before to' })
  .refine((f) => f.to - f.from <= MAX_HOURS * HOUR, { path: ['from'], message: 'logs are kept for 15 days' })
type Filters = z.infer<typeof filters>

/** WHERE clause and parameters. `skip` leaves out one dimension, so a facet counts every value of itself. */
function whereOf(project: string, f: Filters, skip?: 'service' | 'level') {
  const params: Record<string, unknown> = { project, from: f.from / 1000, to: f.to / 1000 }
  const c = [
    'project_id = {project:String}',
    "timestamp >= toDateTime64({from:Float64}, 9, 'UTC') AND timestamp < toDateTime64({to:Float64}, 9, 'UTC')",
  ]
  if (f.service?.length && skip !== 'service') {
    c.push('service IN {services:Array(String)}')
    params.services = f.service
  }
  if (f.level?.length && skip !== 'level') {
    c.push('level IN {levels:Array(String)}')
    params.levels = f.level
  }
  if (f.q?.trim()) {
    // Each word goes through the token index first; the exact text is then matched on what is left.
    const words = [...new Set(f.q.toLowerCase().match(/[a-z0-9]+/g) ?? [])].slice(0, 8)
    words.forEach((w, i) => {
      c.push(`hasToken(lower(body), {w${i}:String})`)
      params[`w${i}`] = w
    })
    c.push('positionCaseInsensitive(body, {q:String}) > 0')
    params.q = f.q.trim()
  }
  f.where?.forEach((cond, i) => {
    const colon = cond.indexOf(':')
    params[`k${i}`] = cond.slice(0, colon)
    params[`v${i}`] = cond.slice(colon + 1)
    c.push(`(attributes[{k${i}:String}] = {v${i}:String} OR resource[{k${i}:String}] = {v${i}:String})`)
  })
  if (f.trace_id) {
    c.push('trace_id = {trace:String}')
    params.trace = f.trace_id.toLowerCase()
  }
  if (f.span_id) {
    c.push('span_id = {span:String}')
    params.span = f.span_id.toLowerCase()
  }
  return { where: c.join(' AND '), params }
}

const INTERVALS = [60, 300, 900, 3600, 4 * 3600, 86_400]

export function registerLogs(api: FastifyInstance, clickhouse: ClickHouseClient) {
  const rows = async <T>(query: string, query_params: Record<string, unknown>) =>
    (
      await clickhouse.query({
        query,
        query_params,
        format: 'JSONEachRow',
        clickhouse_settings: { max_execution_time: 20, prefer_column_name_to_alias: 1, output_format_json_quote_64bit_integers: 0 },
      })
    ).json<T>()
  const parse = <T extends z.ZodType>(schema: T, input: unknown): z.infer<T> => {
    const result = schema.safeParse(input)
    if (!result.success) throw fail(400, problems(result.error))
    return result.data
  }

  const listQuery = filters.and(
    z.object({
      limit: z.coerce.number().int().min(1).max(1000).default(200),
      // Paging: "before" for older pages, "after" for live tail. Nanoseconds since the epoch.
      before: z.string().regex(/^\d{1,20}$/).optional(),
      after: z.string().regex(/^\d{1,20}$/).optional(),
    }),
  )

  // Newest first. Copies from a resent export share an id; LIMIT 1 BY keeps one.
  api.get('/v1/logs', async (req) => {
    const q = parse(listQuery, req.query)
    const { where, params } = whereOf(req.project, q)
    let cursor = ''
    if (q.before) {
      cursor = ' AND toUnixTimestamp64Nano(timestamp) < {before:UInt64}'
      params.before = q.before
    }
    if (q.after) {
      cursor += ' AND toUnixTimestamp64Nano(timestamp) > {after:UInt64}'
      params.after = q.after
    }
    const logs = await rows<Record<string, any>>(
      `SELECT id, formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS time, toString(toUnixTimestamp64Nano(timestamp)) AS ns,
              level, severity_text, service, body, trace_id, span_id, event_name, scope, attributes, resource
       FROM logs WHERE ${where}${cursor}
       ORDER BY timestamp DESC LIMIT 1 BY id LIMIT {limit:UInt32}`,
      { ...params, limit: q.limit },
    )
    return {
      logs: logs.map(({ time: t, ...l }) => ({ ...l, timestamp: t })),
      // Pass as "before" for the next page; null when this page was the last.
      next_before: logs.length === q.limit ? logs.at(-1)!.ns : null,
    }
  })

  // Counts per bucket and level, for the bar chart above the list.
  api.get('/v1/logs/histogram', async (req) => {
    const f = parse(filters, req.query)
    const { where, params } = whereOf(req.project, f)
    const step = INTERVALS.find((s) => (f.to - f.from) / 1000 / s <= 120) ?? 86_400
    const buckets = await rows<{ time: string; level: string; n: number }>(
      `SELECT formatDateTime(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32})), '%FT%TZ', 'UTC') AS time,
              level, count() AS n
       FROM logs WHERE ${where} GROUP BY time, level ORDER BY time`,
      { ...params, step },
    )
    return { interval_seconds: step, buckets: buckets.map((b) => ({ time: b.time, level: b.level, count: b.n })) }
  })

  // How many logs each service and level has, under the other filters: the sidebar's numbers.
  api.get('/v1/logs/facets', async (req) => {
    const f = parse(filters, req.query)
    const byService = whereOf(req.project, f, 'service')
    const byLevel = whereOf(req.project, f, 'level')
    const [services, levels] = await Promise.all([
      rows<{ value: string; n: number }>(`SELECT service AS value, count() AS n FROM logs WHERE ${byService.where} GROUP BY value ORDER BY n DESC LIMIT 200`, byService.params),
      rows<{ value: string; n: number }>(`SELECT level AS value, count() AS n FROM logs WHERE ${byLevel.where} GROUP BY value ORDER BY n DESC`, byLevel.params),
    ])
    const shape = (r: { value: string; n: number }) => ({ value: r.value, count: r.n })
    return { services: services.map(shape), levels: levels.map(shape) }
  })
}
