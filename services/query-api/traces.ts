// APM and traces: services, operations, span search, one trace, and the service map.
import type { ClickHouseClient } from '@clickhouse/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { fail, problems } from './errors.ts'

const HOUR = 3_600_000
const name = z.string().min(1).max(1024)
const time = z.iso.datetime({ offset: true }).transform((t) => Date.parse(t))
const repeated = <T extends z.ZodType>(item: T) => z.union([item.transform((v) => [v]), z.array(item)])

/** A time window, defaulting to the last hour, at most `maxHours` long. */
const windowOf = (maxHours: number) =>
  z
    .object({ from: time.optional(), to: time.optional() })
    .transform((w) => {
      const to = w.to ?? Date.now()
      return { to, from: w.from ?? to - HOUR }
    })
    .refine((w) => w.from < w.to, { path: ['from'], message: 'must be before to' })
    .refine((w) => w.to - w.from <= maxHours * HOUR, { path: ['from'], message: `the window may be at most ${maxHours} hours` })

const ENTRY = "kind IN ('server', 'consumer')"
const QUANTILES = 'quantilesTDigestMerge(0.5, 0.9, 0.95, 0.99)'
const ms = (ns: unknown) => Math.round(Number(ns) / 1e3) / 1e3

type Window = { from: number; to: number }
const between = (column: string) =>
  `${column} >= toDateTime64({from:Float64}, 9, 'UTC') AND ${column} < toDateTime64({to:Float64}, 9, 'UTC')`
const windowParams = (w: Window) => ({ from: w.from / 1000, to: w.to / 1000 })

const INTERVALS = { minute: 60, '5m': 300, hour: 3600 } as const
const pickInterval = (w: Window): keyof typeof INTERVALS => (w.to - w.from <= 3 * HOUR ? 'minute' : w.to - w.from <= 24 * HOUR ? '5m' : 'hour')

export function registerTraces(api: FastifyInstance, clickhouse: ClickHouseClient) {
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

  // Each service's golden signals. Entry spans (server, consumer) describe what callers see; a service
  // with none (a frontend, a batch job) falls back to all its spans.
  api.get('/v1/services', async (req) => {
    const w = parse(windowOf(24 * 30), req.query)
    const seconds = (w.to - w.from) / 1000
    const result = await rows<Record<string, any>>(
      `SELECT service,
              sumIf(calls, e) AS entry_calls, sumIf(errors, e) AS entry_errors, ${QUANTILES.replace('Merge', 'MergeIf')}(duration, e) AS entry_q,
              sum(calls) AS all_calls, sum(errors) AS all_errors, ${QUANTILES}(duration) AS all_q
       FROM (SELECT *, ${ENTRY} AS e FROM span_metrics_1m
             WHERE project_id = {project:String} AND minute >= toDateTime({from:Float64}) AND minute < toDateTime({to:Float64}))
       GROUP BY service ORDER BY all_calls DESC LIMIT 500`,
      { project: req.project, ...windowParams(w) },
    )
    return {
      services: result.map((r) => {
        const entry = r.entry_calls > 0
        const calls = entry ? r.entry_calls : r.all_calls
        const errors = entry ? r.entry_errors : r.all_errors
        const q = (entry ? r.entry_q : r.all_q) as number[]
        return {
          service: r.service,
          calls,
          errors,
          error_rate: calls ? errors / calls : 0,
          rate_per_second: calls / seconds,
          p50_ms: ms(q[0]),
          p90_ms: ms(q[1]),
          p95_ms: ms(q[2]),
          p99_ms: ms(q[3]),
          measured_on: entry ? 'entry spans' : 'all spans',
        }
      }),
    }
  })

  api.get<{ Params: { service: string } }>('/v1/services/:service', async (req) => {
    const w = parse(windowOf(24 * 30), req.query)
    const interval = pickInterval(w)
    const params = { project: req.project, service: req.params.service, step: INTERVALS[interval], ...windowParams(w) }
    const scope = `project_id = {project:String} AND service = {service:String} AND minute >= toDateTime({from:Float64}) AND minute < toDateTime({to:Float64})`
    const [hasEntry] = await rows<{ n: number }>(`SELECT countIf(${ENTRY}) AS n FROM span_metrics_1m WHERE ${scope}`, params)
    const kindFilter = hasEntry?.n ? ` AND ${ENTRY}` : ''
    const [series, operations] = await Promise.all([
      rows<Record<string, any>>(
        `SELECT formatDateTime(toStartOfInterval(minute, toIntervalSecond({step:UInt32})), '%FT%TZ', 'UTC') AS time,
                sum(calls) AS n, sum(errors) AS failed, ${QUANTILES}(duration) AS q
         FROM span_metrics_1m WHERE ${scope}${kindFilter} GROUP BY time ORDER BY time`,
        params,
      ),
      rows<Record<string, any>>(
        // Aliases differ from column names: this client prefers columns, so ORDER BY calls would mean the raw column.
        `SELECT name, any(kind) AS span_kind, sum(calls) AS n, sum(errors) AS failed, ${QUANTILES}(duration) AS q
         FROM span_metrics_1m WHERE ${scope} GROUP BY name ORDER BY n DESC LIMIT 200`,
        params,
      ),
    ])
    if (series.length === 0 && operations.length === 0) throw fail(404, 'no spans for this service in the window')
    return {
      service: req.params.service,
      interval_seconds: INTERVALS[interval],
      series: series.map((r) => ({
        time: r.time,
        rate_per_second: r.n / INTERVALS[interval],
        error_rate: r.n ? r.failed / r.n : 0,
        p50_ms: ms(r.q[0]),
        p95_ms: ms(r.q[2]),
        p99_ms: ms(r.q[3]),
      })),
      operations: operations.map((r) => ({
        name: r.name,
        kind: r.span_kind,
        calls: r.n,
        errors: r.failed,
        error_rate: r.n ? r.failed / r.n : 0,
        p50_ms: ms(r.q[0]),
        p95_ms: ms(r.q[2]),
        p99_ms: ms(r.q[3]),
      })),
    }
  })

  // What a service calls: other HTTP/gRPC endpoints (by host or peer service) and databases (by system,
  // operation and table). From its client spans, so it works for third-party APIs that send no spans.
  api.get<{ Params: { service: string } }>('/v1/services/:service/dependencies', async (req) => {
    const w = parse(windowOf(24 * 7), req.query)
    const params = { project: req.project, service: req.params.service, ...windowParams(w) }
    const scope = `project_id = {project:String} AND service = {service:String} AND kind IN ('client', 'producer') AND ${between('timestamp')}`
    const stats = `count() AS n, countIf(status_code = 2) AS failed, quantiles(0.5, 0.95, 0.99)(duration_ns) AS q`
    const [external, databases] = await Promise.all([
      rows<Record<string, any>>(
        `SELECT coalesce(nullIf(peer_service, ''), nullIf(attributes['server.address'], ''), nullIf(attributes['net.peer.name'], ''),
                         nullIf(domain(attributes['url.full']), ''), nullIf(domain(attributes['http.url']), ''), 'unknown') AS target,
                ${stats}
         FROM spans WHERE ${scope} AND db_system = ''
         GROUP BY target ORDER BY n DESC LIMIT 200`,
        params,
      ),
      rows<Record<string, any>>(
        `SELECT db_system AS system,
                coalesce(nullIf(attributes['db.operation.name'], ''), nullIf(attributes['db.operation'], ''), name) AS operation,
                coalesce(nullIf(attributes['db.collection.name'], ''), attributes['db.sql.table']) AS collection,
                ${stats}
         FROM spans WHERE ${scope} AND db_system != ''
         GROUP BY system, operation, collection ORDER BY n DESC LIMIT 200`,
        params,
      ),
    ])
    const shape = ({ n, failed, q, ...rest }: Record<string, any>) => ({
      ...rest,
      calls: n,
      errors: failed,
      error_rate: n ? failed / n : 0,
      p50_ms: ms(q[0]),
      p95_ms: ms(q[1]),
      p99_ms: ms(q[2]),
    })
    return { external: external.map(shape), databases: databases.map(shape) }
  })

  const searchQuery = z
    .strictObject({
      from: z.string().optional(),
      to: z.string().optional(),
      service: repeated(z.string().max(256)).optional(),
      operation: name.optional(),
      status: z.enum(['error', 'ok']).optional(),
      min_ms: z.coerce.number().nonnegative().optional(),
      max_ms: z.coerce.number().positive().optional(),
      // "key:value" on span or resource attributes. Repeat to add conditions.
      where: repeated(z.string().max(1024).regex(/^[^:]+:/, 'must look like key:value')).pipe(z.array(z.string()).max(10)).optional(),
      root: z.enum(['true', 'false']).default('true'),
      trace_id: z.string().regex(/^[0-9a-fA-F]{32}$/).optional(),
      limit: z.coerce.number().int().min(1).max(1000).default(100),
    })

  // Span search. By default only trace roots, so each row is one request.
  api.get('/v1/traces', async (req) => {
    const q = parse(searchQuery, req.query)
    const w = parse(windowOf(24 * 15), { from: q.from, to: q.to })
    const params: Record<string, unknown> = { project: req.project, ...windowParams(w), limit: q.limit }
    const scope = [`project_id = {project:String}`, between('timestamp')]
    // What the user is looking for: spans of this service, with this status, these attributes...
    const match: string[] = []
    if (q.service?.length) {
      match.push('service IN {services:Array(String)}')
      params.services = q.service
    }
    if (q.operation) {
      match.push('name = {operation:String}')
      params.operation = q.operation
    }
    if (q.status) match.push(q.status === 'error' ? 'status_code = 2' : 'status_code != 2')
    q.where?.forEach((cond, i) => {
      const colon = cond.indexOf(':')
      params[`k${i}`] = cond.slice(0, colon)
      params[`v${i}`] = cond.slice(colon + 1)
      match.push(`(attributes[{k${i}:String}] = {v${i}:String} OR resource[{k${i}:String}] = {v${i}:String})`)
    })
    // ...and how long the listed span took: the request itself in roots mode.
    const timing: string[] = []
    if (q.min_ms !== undefined) {
      timing.push('duration_ns >= {min:UInt64}')
      params.min = Math.round(q.min_ms * 1e6)
    }
    if (q.max_ms !== undefined) {
      timing.push('duration_ns <= {max:UInt64}')
      params.max = Math.round(q.max_ms * 1e6)
    }
    let conditions: string[]
    if (q.trace_id) {
      params.trace = q.trace_id.toLowerCase()
      conditions = [...scope, 'trace_id = {trace:String}', ...match, ...timing]
    } else if (q.root === 'true') {
      // One row per request: the root span of every trace that contains a matching span, so filtering
      // by a downstream service ("payment errors") finds the requests that went through it.
      conditions = [...scope, "parent_span_id = ''", ...timing]
      if (match.length) conditions.push(`trace_id IN (SELECT trace_id FROM spans WHERE ${[...scope, ...match].join(' AND ')})`)
    } else {
      conditions = [...scope, ...match, ...timing]
    }
    const where = conditions.join(' AND ')
    const [spans, [summary]] = await Promise.all([
      rows<Record<string, any>>(
        `SELECT trace_id, span_id, service, name, kind, formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS timestamp,
                duration_ns, status_code, status_message, http_method, http_route, http_status_code
         FROM spans WHERE ${where} ORDER BY timestamp DESC LIMIT {limit:UInt32}`,
        params,
      ),
      rows<Record<string, any>>(
        `SELECT count() AS total, countIf(status_code = 2) AS errors,
                quantiles(0.5, 0.95, 0.99)(duration_ns) AS q, max(duration_ns) AS max
         FROM spans WHERE ${where}`,
        params,
      ),
    ])
    return {
      from: new Date(w.from).toISOString(),
      to: new Date(w.to).toISOString(),
      total: summary?.total ?? 0,
      errors: summary?.errors ?? 0,
      p50_ms: ms(summary?.q?.[0] ?? 0),
      p95_ms: ms(summary?.q?.[1] ?? 0),
      p99_ms: ms(summary?.q?.[2] ?? 0),
      max_ms: ms(summary?.max ?? 0),
      spans: spans.map(({ duration_ns, ...s }) => ({ ...s, duration_ms: ms(duration_ns) })),
    }
  })

  // One whole trace. The bloom filter on trace_id skips the granules that cannot contain it.
  api.get<{ Params: { trace: string } }>('/v1/traces/:trace', async (req) => {
    if (!/^[0-9a-fA-F]{32}$/.test(req.params.trace)) throw fail(400, 'trace id must be 32 hex characters')
    const spans = await rows<Record<string, any>>(
      `SELECT span_id, parent_span_id, service, name, kind, formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS timestamp,
              toUnixTimestamp64Nano(timestamp) AS start_ns, duration_ns, status_code, status_message,
              attributes, resource, events, links
       FROM spans FINAL WHERE project_id = {project:String} AND trace_id = {trace:String}
       ORDER BY timestamp LIMIT 10000`,
      { project: req.project, trace: req.params.trace.toLowerCase() },
    )
    if (spans.length === 0) throw fail(404, 'no spans with this trace id (traces are kept for 15 days)')
    const start = Math.min(...spans.map((s) => Number(s.start_ns)))
    const end = Math.max(...spans.map((s) => Number(s.start_ns) + Number(s.duration_ns)))
    return {
      trace_id: req.params.trace.toLowerCase(),
      start: spans[0]!.timestamp,
      duration_ms: ms(end - start),
      services: [...new Set(spans.map((s) => s.service))],
      spans: spans.map(({ start_ns, duration_ns, events, links, ...s }) => ({
        ...s,
        offset_ms: ms(Number(start_ns) - start),
        duration_ms: ms(duration_ns),
        // Named tuples arrive as objects.
        events: (events as { timestamp: string; name: string; attributes: string }[]).map((e) => ({
          timestamp: e.timestamp,
          name: e.name,
          attributes: JSON.parse(e.attributes || '{}'),
        })),
        links: links as { trace_id: string; span_id: string }[],
      })),
    }
  })

  // Who calls whom: a span whose parent is in another service is a call between them. Spans that call a
  // database (db.system) become an edge to it, since databases send no spans of their own.
  api.get('/v1/service-map', async (req) => {
    const w = parse(windowOf(24), req.query)
    const params = { project: req.project, ...windowParams(w) }
    const scope = `project_id = {project:String} AND ${between('timestamp')}`
    type EdgeRow = { source: string; target: string; calls: number; errors: number; p95: number }
    const [calls, databases] = await Promise.all([
      rows<EdgeRow>(
        `SELECT p.service AS source, c.service AS target, count() AS calls, countIf(c.status_code = 2) AS errors,
                quantile(0.95)(c.duration_ns) AS p95
         FROM (SELECT trace_id, parent_span_id, service, status_code, duration_ns FROM spans WHERE ${scope} AND parent_span_id != '') AS c
         INNER JOIN (SELECT trace_id, span_id, service FROM spans WHERE ${scope}) AS p
           ON c.trace_id = p.trace_id AND c.parent_span_id = p.span_id
         WHERE p.service != c.service
         GROUP BY source, target`,
        params,
      ),
      rows<EdgeRow>(
        `SELECT service AS source, db_system AS target, count() AS calls, countIf(status_code = 2) AS errors,
                quantile(0.95)(duration_ns) AS p95
         FROM spans WHERE ${scope} AND kind = 'client' AND db_system != ''
         GROUP BY source, target`,
        params,
      ),
    ])
    const edges = [
      ...calls.map((e) => ({ ...e, type: 'service' as const })),
      ...databases.map((e) => ({ ...e, type: 'database' as const })),
    ].map(({ p95, ...e }) => ({ ...e, error_rate: e.calls ? e.errors / e.calls : 0, p95_ms: ms(p95) }))
    const nodes = new Map<string, 'service' | 'database'>()
    for (const e of edges) {
      nodes.set(e.source, nodes.get(e.source) ?? 'service')
      if (!nodes.has(e.target) || e.type === 'service') nodes.set(e.target, e.type)
    }
    return { nodes: [...nodes].map(([id, type]) => ({ id, type })), edges }
  })
}
