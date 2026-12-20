import type { ClickHouseClient } from '@clickhouse/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { fail, problems } from './errors.ts'

const INTERVALS = {
  minute: { ms: 60_000, sql: 'toStartOfMinute(timestamp)' },
  quarter_hour: { ms: 900_000, sql: 'toStartOfFifteenMinutes(timestamp)' },
  hour: { ms: 3_600_000, sql: 'toStartOfHour(timestamp)' },
  day: { ms: 86_400_000, sql: 'toStartOfDay(timestamp)' },
}
// Only these fixed fragments reach the SQL text. Everything from the caller is a bound parameter.
const NUMBER = `JSONExtract(properties, {property:String}, 'Nullable(Float64)')`
const MEASURES = {
  count: 'count()',
  unique: `uniqExactIf(if(user_id != '', user_id, anonymous_id), user_id != '' OR anonymous_id != '')`,
  sum: `sum(${NUMBER})`,
  avg: `avg(${NUMBER})`,
  min: `min(${NUMBER})`,
  max: `max(${NUMBER})`,
  p50: `quantile(0.5)(${NUMBER})`,
  p95: `quantile(0.95)(${NUMBER})`,
  p99: `quantile(0.99)(${NUMBER})`,
}
const MAX_ROWS = 20_000

const name = z.string().min(1).max(128)
const time = z.iso.datetime({ offset: true }).transform((t) => Date.parse(t))
const querySchema = z
  .strictObject({
    // Omitted: all events together.
    event_name: name.optional(),
    measure: z.enum(Object.keys(MEASURES) as (keyof typeof MEASURES)[]).default('count'),
    property: name.optional(),
    // A top-level property key, or "$event" to split by event name.
    group_by: name.optional(),
    where: z
      .union([z.string().transform((s) => [s]), z.array(z.string())])
      .pipe(z.array(z.string().max(1024).regex(/^[^:]+:/, 'must look like property:value')).max(10))
      .default([]),
    from: time.optional(),
    to: time.optional(),
    interval: z.enum(['minute', 'quarter_hour', 'hour', 'day']).optional(),
    limit: z.coerce.number().int().min(1).max(1000).default(10),
  })
  .transform((q) => {
    const to = q.to ?? Date.now()
    return { ...q, to, from: q.from ?? to - 86_400_000 }
  })
  .superRefine((q, ctx) => {
    const issue = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message })
    if (q.from >= q.to) issue('from', 'must be before to')
    if (!q.property && q.measure !== 'count' && q.measure !== 'unique') issue('property', `required for ${q.measure}`)
    if (q.interval && ((q.to - q.from) / INTERVALS[q.interval].ms) * (q.group_by ? q.limit : 1) > MAX_ROWS) {
      issue('interval', `more than ${MAX_ROWS} rows; use a longer interval, a shorter range or a lower limit`)
    }
  })

export function registerEventStats(api: FastifyInstance, clickhouse: ClickHouseClient) {
  // ponytail: scans raw events, with FINAL so redelivered copies are not counted. Add a rollup per
  // event name if one project's busiest event outgrows the 10 s limit.
  api.get('/v1/events/stats', async (req) => {
    const query = querySchema.safeParse(req.query)
    if (!query.success) throw fail(400, problems(query.error))
    const q = query.data

    const params: Record<string, unknown> = {
      project: req.project,
      event: q.event_name,
      from: q.from / 1000,
      to: q.to / 1000,
      property: q.property,
      group: q.group_by,
      limit: q.limit,
    }
    const conditions = q.where.map((w, i) => {
      const colon = w.indexOf(':')
      params[`key${i}`] = w.slice(0, colon)
      params[`value${i}`] = w.slice(colon + 1)
      return ` AND JSONExtract(properties, {key${i}:String}, 'Nullable(String)') = {value${i}:String}`
    })
    const measure =
      q.measure === 'unique' && q.property ? `uniqExact(JSONExtract(properties, {property:String}, 'Nullable(String)'))` : MEASURES[q.measure]
    const dimensions = [
      ...(q.interval ? [`formatDateTime(${INTERVALS[q.interval].sql}, '%FT%TZ', 'UTC') AS time`] : []),
      // "$event" splits by event name; anything else is a property key.
      ...(q.group_by === '$event'
        ? ['toNullable(toString(event_name)) AS group']
        : q.group_by
          ? [`JSONExtract(properties, {group:String}, 'Nullable(String)') AS group`]
          : []),
    ]
    const keys = [...(q.interval ? ['time'] : []), ...(q.group_by ? ['group'] : [])]
    const result = await clickhouse
      .query({
        query: `
          SELECT ${[...dimensions, `toFloat64(${measure}) AS value`].join(', ')}
          FROM raw_events FINAL
          WHERE project_id = {project:String}${q.event_name ? ' AND event_name = {event:String}' : ''}
            AND timestamp >= toDateTime64({from:Float64}, 3, 'UTC') AND timestamp < toDateTime64({to:Float64}, 3, 'UTC')${conditions.join('')}
          ${keys.length ? `GROUP BY ${keys.join(', ')}` : ''}
          ORDER BY ${q.interval ? 'time, ' : ''}value DESC NULLS LAST${q.group_by ? ', group' : ''}
          ${q.group_by ? `LIMIT {limit:UInt32}${q.interval ? ' BY time' : ''}` : ''}`,
        query_params: params,
        format: 'JSONEachRow',
        // Copies of an event share its timestamp, so they are always in the same monthly partition.
        clickhouse_settings: { max_execution_time: 10, do_not_merge_across_partitions_select_final: 1 },
      })
      .catch((err: { code?: unknown }) => {
        throw String(err.code) === '159' ? fail(503, 'query took longer than 10 s; use a shorter range') : err
      })
    return {
      event_name: q.event_name ?? null,
      measure: q.measure,
      from: new Date(q.from).toISOString(),
      to: new Date(q.to).toISOString(),
      rows: await result.json(),
    }
  })
}
