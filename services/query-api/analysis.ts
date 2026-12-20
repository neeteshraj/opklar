// Funnels and retention. Both count people, following anonymous visitors into their user ids.
import type { ClickHouseClient } from '@clickhouse/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { fail, problems } from './errors.ts'

const DAY = 86_400_000
const name = z.string().min(1).max(128)
const time = z.iso.datetime({ offset: true }).transform((t) => Date.parse(t))
const repeated = <T extends z.ZodType>(item: T) => z.union([item.transform((v) => [v]), z.array(item)])

// Each event's person: its user_id, else the user its anonymous_id was last linked to, else the anonymous_id.
const PEOPLE = `
  ids AS (SELECT anonymous_id, argMax(user_id, seen_at) AS linked FROM identities
          WHERE project_id = {project:String} GROUP BY anonymous_id),
  events AS (SELECT e.event_name AS event_name, e.timestamp AS timestamp,
                    if(e.user_id != '', e.user_id, if(ids.linked != '', ids.linked, e.anonymous_id)) AS person
             FROM raw_events AS e LEFT JOIN ids ON e.anonymous_id = ids.anonymous_id
             WHERE e.project_id = {project:String} AND (e.user_id != '' OR e.anonymous_id != ''))`

const DURATION = /^(\d+)(m|h|d)$/
const seconds = (d: string) => {
  const [, n, unit] = DURATION.exec(d)!
  return Number(n) * { m: 60, h: 3600, d: 86_400 }[unit as 'm' | 'h' | 'd']
}

const funnelQuery = z
  .strictObject({
    steps: repeated(name).pipe(z.array(name).min(2).max(10)),
    window: z.string().regex(DURATION, 'must look like 30m, 1h or 7d').default('1d'),
    from: time.optional(),
    to: time.optional(),
  })
  .transform((q) => ({ ...q, to: q.to ?? Date.now(), from: q.from ?? (q.to ?? Date.now()) - 30 * DAY, window: seconds(q.window) }))
  .refine((q) => q.window > 0 && q.window <= 90 * 86_400, { path: ['window'], message: 'must be between 1 minute and 90 days' })
  .refine((q) => q.from < q.to, { path: ['from'], message: 'must be before to' })

const UNITS = {
  day: { start: 'toStartOfDay', diff: 'day', add: (t: Date, k: number) => t.setUTCDate(t.getUTCDate() + k) },
  week: { start: 'toMonday', diff: 'week', add: (t: Date, k: number) => t.setUTCDate(t.getUTCDate() + 7 * k) },
  month: { start: 'toStartOfMonth', diff: 'month', add: (t: Date, k: number) => t.setUTCMonth(t.getUTCMonth() + k) },
}
const retentionQuery = z
  .strictObject({
    start_event: name,
    // Omitted: any event counts as coming back.
    return_event: name.optional(),
    unit: z.enum(['day', 'week', 'month']).default('week'),
    periods: z.coerce.number().int().min(1).max(30).default(8),
    from: time.optional(),
    to: time.optional(),
  })
  .transform((q) => {
    const to = q.to ?? Date.now()
    const span = { day: DAY, week: 7 * DAY, month: 31 * DAY }[q.unit] * (q.periods + 1)
    return { ...q, to, from: q.from ?? to - span }
  })
  .refine((q) => q.from < q.to, { path: ['from'], message: 'must be before to' })

export function registerAnalysis(api: FastifyInstance, clickhouse: ClickHouseClient) {
  const rows = async <T>(query: string, query_params: Record<string, unknown>) =>
    (
      await clickhouse.query({
        query,
        query_params,
        format: 'JSONEachRow',
        clickhouse_settings: { max_execution_time: 20, prefer_column_name_to_alias: 1 },
      })
    ).json<T>()
  const parse = <T extends z.ZodType>(schema: T, input: unknown): z.infer<T> => {
    const result = schema.safeParse(input)
    if (!result.success) throw fail(400, problems(result.error))
    return result.data
  }

  // windowFunnel: a person reaches step k if they did steps 1..k in order, all within `window` of step 1.
  api.get('/v1/funnels', async (req) => {
    const q = parse(funnelQuery, req.query)
    const conditions = q.steps.map((_, i) => `event_name = {s${i}:String}`).join(', ')
    const levels = await rows<{ level: number; people: string }>(
      `WITH ${PEOPLE}
       SELECT level, toUInt64(count()) AS people FROM (
         SELECT person, windowFunnel({window:UInt64})(toDateTime(timestamp), ${conditions}) AS level
         FROM events
         WHERE event_name IN {steps:Array(String)}
           AND timestamp >= toDateTime64({from:Float64}, 3, 'UTC') AND timestamp < toDateTime64({to:Float64}, 3, 'UTC')
         GROUP BY person)
       WHERE level > 0 GROUP BY level`,
      {
        project: req.project,
        steps: q.steps,
        window: q.window,
        from: q.from / 1000,
        to: q.to / 1000,
        ...Object.fromEntries(q.steps.map((s, i) => [`s${i}`, s])),
      },
    )
    const reached = q.steps.map((_, i) => levels.filter((l) => l.level >= i + 1).reduce((sum, l) => sum + Number(l.people), 0))
    return {
      window_seconds: q.window,
      from: new Date(q.from).toISOString(),
      to: new Date(q.to).toISOString(),
      steps: q.steps.map((event_name, i) => ({
        event_name,
        people: reached[i],
        conversion_from_previous: i === 0 ? 1 : reached[i - 1] ? reached[i]! / reached[i - 1]! : 0,
        conversion_from_start: reached[0] ? reached[i]! / reached[0] : 0,
      })),
    }
  })

  // A cohort is everyone whose first-ever start_event fell in the same day, week or month.
  api.get('/v1/retention', async (req) => {
    const q = parse(retentionQuery, req.query)
    const unit = UNITS[q.unit]
    const params = {
      project: req.project,
      start: q.start_event,
      back: q.return_event,
      periods: q.periods,
      from: q.from / 1000,
      to: q.to / 1000,
    }
    const starts = `starts AS (SELECT person, ${unit.start}(min(timestamp)) AS cohort FROM events
                     WHERE event_name = {start:String} GROUP BY person
                     HAVING min(timestamp) >= toDateTime64({from:Float64}, 3, 'UTC') AND min(timestamp) < toDateTime64({to:Float64}, 3, 'UTC'))`
    const [sizes, returns] = await Promise.all([
      rows<{ cohort: string; people: string }>(
        `WITH ${PEOPLE}, ${starts}
         SELECT formatDateTime(cohort, '%F') AS cohort, toUInt64(count()) AS people FROM starts GROUP BY cohort ORDER BY cohort`,
        params,
      ),
      rows<{ cohort: string; period: number; people: string }>(
        `WITH ${PEOPLE}, ${starts},
           activity AS (SELECT DISTINCT person, ${unit.start}(timestamp) AS bucket FROM events
                        WHERE timestamp >= toDateTime64({from:Float64}, 3, 'UTC') ${q.return_event ? 'AND event_name = {back:String}' : ''})
         SELECT formatDateTime(s.cohort, '%F') AS cohort, toUInt32(dateDiff('${unit.diff}', s.cohort, a.bucket)) AS period,
                toUInt64(uniqExact(s.person)) AS people
         FROM starts AS s INNER JOIN activity AS a ON s.person = a.person
         WHERE a.bucket > s.cohort AND dateDiff('${unit.diff}', s.cohort, a.bucket) <= {periods:UInt32}
         GROUP BY cohort, period`,
        params,
      ),
    ])
    const now = Date.now()
    return {
      start_event: q.start_event,
      return_event: q.return_event ?? null,
      unit: q.unit,
      periods: q.periods,
      cohorts: sizes.map(({ cohort, people }) => ({
        cohort,
        people: Number(people),
        // null: that period has not started yet for this cohort.
        returned: Array.from({ length: q.periods }, (_, k) => {
          const start = new Date(`${cohort}T00:00:00Z`)
          unit.add(start, k + 1)
          if (start.getTime() > now) return null
          return Number(returns.find((r) => r.cohort === cohort && r.period === k + 1)?.people ?? 0)
        }),
      })),
    }
  })
}
