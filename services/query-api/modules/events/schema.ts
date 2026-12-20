import { z } from 'zod'
import { isoTime } from '../../lib/http.ts'

export const INTERVALS = {
  minute: { ms: 60_000, sql: 'toStartOfMinute(timestamp)' },
  quarter_hour: { ms: 900_000, sql: 'toStartOfFifteenMinutes(timestamp)' },
  hour: { ms: 3_600_000, sql: 'toStartOfHour(timestamp)' },
  day: { ms: 86_400_000, sql: 'toStartOfDay(timestamp)' },
}
// Only these fixed fragments reach the SQL text. Everything from the caller is a bound parameter.
const NUMBER = `JSONExtract(properties, {property:String}, 'Nullable(Float64)')`
export const MEASURES = {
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
export const statsQuery = z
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
    from: isoTime.optional(),
    to: isoTime.optional(),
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
export type StatsQuery = z.infer<typeof statsQuery>
