// Exceptions grouped by cause: what is failing, since when, how often, for how many people, and where.
import type { ClickHouseClient } from '@clickhouse/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { chTime } from './dashboards.ts'
import { fail, problems } from './errors.ts'

const HOUR = 3_600_000
const time = z.iso.datetime({ offset: true }).transform((t) => Date.parse(t))
const repeated = <T extends z.ZodType>(item: T) => z.union([item.transform((v) => [v]), z.array(item)])
const fingerprint = z.string().regex(/^[0-9a-f]{16}$/)
const windowSchema = z
  .object({ from: time.optional(), to: time.optional() })
  .transform((w) => ({ to: w.to ?? Date.now(), from: w.from ?? (w.to ?? Date.now()) - 24 * HOUR }))
  .refine((w) => w.from < w.to, { path: ['from'], message: 'must be before to' })
  .refine((w) => w.to - w.from <= 15 * 24 * HOUR, { path: ['from'], message: 'exceptions are kept for 15 days' })
const listSchema = z.object({
  // open: unresolved, and resolved ones that came back. The default.
  status: z.enum(['open', 'resolved', 'ignored', 'all']).default('open'),
  service: repeated(z.string().max(256)).optional(),
  q: z.string().max(500).optional(),
  trace_id: z.string().regex(/^[0-9a-f]{32}$/).optional(),
  // Only groups that start most of their failures, leaving out the same failure passed up through callers.
  origin: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
})
const STATES = { open: ['unresolved', 'regressed'], resolved: ['resolved'], ignored: ['ignored'], all: ['unresolved', 'regressed', 'resolved', 'ignored'] }
// The person affected, under either attribute name in use.
const USER = "coalesce(nullIf(attributes['enduser.id'], ''), attributes['user.id'])"
const ISO = (col: string) => `formatDateTime(${col}, '%FT%T.%fZ', 'UTC')`
// A group's decided status, joined in. "regressed": resolved, then seen again afterwards.
const STATUS_JOIN = `LEFT JOIN (SELECT fingerprint, status, updated_at FROM exception_status FINAL WHERE project_id = {project:String}) st USING fingerprint`
const STATE = "multiIf(st.status = 'resolved' AND last_at > st.updated_at, 'regressed', st.status = '', 'unresolved', st.status)"

export function registerExceptions(api: FastifyInstance, clickhouse: ClickHouseClient) {
  const rows = async <T>(query: string, query_params: Record<string, unknown>) =>
    (await clickhouse.query({ query, query_params, format: 'JSONEachRow', clickhouse_settings: { max_execution_time: 30, output_format_json_quote_64bit_integers: 0 } })).json<T>()
  const parse = <T extends z.ZodType>(schema: T, input: unknown): z.infer<T> => {
    const result = schema.safeParse(input)
    if (!result.success) throw fail(400, problems(result.error))
    return result.data
  }
  const scope = "project_id = {project:String} AND timestamp >= toDateTime64({from:Float64}, 9, 'UTC') AND timestamp < toDateTime64({to:Float64}, 9, 'UTC')"
  const stepFor = (w: { from: number; to: number }) => Math.max(60, Math.ceil((w.to - w.from) / 1000 / 48 / 60) * 60)

  api.get('/v1/exceptions', async (req) => {
    const w = parse(windowSchema, req.query)
    const f = parse(listSchema, req.query)
    const params: Record<string, unknown> = { project: req.project, from: w.from / 1000, to: w.to / 1000, states: STATES[f.status] }
    const conditions = [scope]
    if (f.service?.length) {
      conditions.push('service IN {services:Array(String)}')
      params.services = f.service
    }
    if (f.trace_id) {
      conditions.push('trace_id = {trace:String}')
      params.trace = f.trace_id
    }
    if (f.q) {
      conditions.push('(positionCaseInsensitive(message, {q:String}) > 0 OR positionCaseInsensitive(type, {q:String}) > 0 OR positionCaseInsensitive(culprit, {q:String}) > 0)')
      params.q = f.q
    }
    const groups = await rows<Record<string, any>>(
      `SELECT fingerprint, last_type, last_message, last_culprit, services, events, users, traced, started, last_at, ${ISO('last_at')} AS last_seen, ${STATE} AS state
       FROM (
         SELECT fingerprint, argMax(type, timestamp) AS last_type, argMax(message, timestamp) AS last_message, argMax(culprit, timestamp) AS last_culprit,
                groupUniqArray(5)(service) AS services, count() AS events, uniqExactIf(${USER}, ${USER} != '') AS users, max(timestamp) AS last_at,
                uniqExactIf(trace_id, trace_id != '') AS traced, uniqExactIf(trace_id, origin AND trace_id != '') AS started
         FROM (
           -- Judged over every exception in the window, before filters drop the other services in a trace.
           SELECT *, trace_id = '' OR NOT has(groupArray(parent_span_id) OVER (PARTITION BY trace_id), span_id) AS origin
           FROM exceptions WHERE ${scope}
         )
         WHERE ${conditions.join(' AND ')} GROUP BY fingerprint ${f.origin ? 'HAVING started * 2 >= traced' : ''}
       ) AS g ${STATUS_JOIN}
       WHERE state IN {states:Array(String)}
       ORDER BY events DESC LIMIT 200`,
      params,
    )
    if (!groups.length) return { interval_seconds: stepFor(w), groups: [] }
    const fps = groups.map((g) => g.fingerprint)
    const step = stepFor(w)
    const [firsts, buckets] = await Promise.all([
      // First seen across all retention, not just this window: "new" means new.
      rows<{ fingerprint: string; first_seen: string }>(
        `SELECT fingerprint, ${ISO('min(timestamp)')} AS first_seen FROM exceptions WHERE project_id = {project:String} AND fingerprint IN {fps:Array(String)} GROUP BY fingerprint`,
        { project: req.project, fps },
      ),
      rows<{ fingerprint: string; t: number; n: number }>(
        `SELECT fingerprint, toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS t, count() AS n
         FROM exceptions WHERE ${scope} AND fingerprint IN {fps:Array(String)} GROUP BY fingerprint, t`,
        { ...params, fps, step },
      ),
    ])
    const first = new Map(firsts.map((r) => [r.fingerprint, r.first_seen]))
    const counts = new Map<string, Map<number, number>>()
    for (const b of buckets) counts.set(b.fingerprint, (counts.get(b.fingerprint) ?? new Map()).set(b.t, b.n))
    const start = Math.floor(w.from / 1000 / step) * step
    const slots = Math.ceil((w.to / 1000 - start) / step)
    return {
      interval_seconds: step,
      groups: groups.map((g) => ({
        fingerprint: g.fingerprint,
        type: g.last_type,
        message: g.last_message,
        culprit: g.last_culprit,
        services: g.services,
        events: g.events,
        users: g.users,
        first_seen: first.get(g.fingerprint) ?? g.last_seen,
        last_seen: g.last_seen,
        status: g.state,
        // Of the traces it appears in, the share where it was thrown rather than passed up. null: never in a trace.
        origin_share: g.traced ? g.started / g.traced : null,
        trend: Array.from({ length: slots }, (_, i) => counts.get(g.fingerprint)?.get(start + i * step) ?? 0),
      })),
    }
  })

  api.get<{ Params: { fingerprint: string } }>('/v1/exceptions/:fingerprint', async (req) => {
    const fp = parse(fingerprint, req.params.fingerprint)
    const w = parse(windowSchema, req.query)
    const step = stepFor(w)
    const params = { project: req.project, fp, from: w.from / 1000, to: w.to / 1000, step }
    const group = `${scope} AND fingerprint = {fp:String}`
    // The traces this group appears in, to find what else failed in them and what failed first.
    const shared = `trace_id IN (SELECT DISTINCT trace_id FROM exceptions WHERE ${group} AND trace_id != '' LIMIT 1000)`
    const [[summary], [latest], series, breakdown, messages, recent, [status], related] = await Promise.all([
      rows<Record<string, any>>(
        `SELECT count() AS events, uniqExactIf(${USER}, ${USER} != '') AS users, groupUniqArray(10)(service) AS services,
                ${ISO('min(timestamp)')} AS first_in_range, ${ISO('max(timestamp)')} AS last_seen, countIf(escaped) AS escaped
         FROM exceptions WHERE ${group}`,
        params,
      ),
      rows<Record<string, any>>(
        `SELECT type, message, stacktrace, culprit, service, operation, trace_id, span_id, source, resource, ${ISO('timestamp')} AS at,
                (SELECT ${ISO('min(timestamp)')} FROM exceptions WHERE project_id = {project:String} AND fingerprint = {fp:String}) AS first_seen
         FROM exceptions WHERE project_id = {project:String} AND fingerprint = {fp:String} ORDER BY timestamp DESC LIMIT 1`,
        params,
      ),
      rows<{ t: number; n: number }>(
        `SELECT toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS t, count() AS n FROM exceptions WHERE ${group} GROUP BY t ORDER BY t`,
        params,
      ),
      // Where it happens: which values of each dimension carry it, most first.
      rows<{ key: string; value: string; n: number }>(
        `SELECT kv.1 AS key, kv.2 AS value, count() AS n FROM exceptions
         ARRAY JOIN [('service', service), ('operation', operation), ('http.route', attributes['http.route']),
                     ('service.version', resource['service.version']),
                     ('environment', coalesce(nullIf(resource['deployment.environment.name'], ''), resource['deployment.environment'])),
                     ('host', coalesce(nullIf(resource['k8s.pod.name'], ''), resource['host.name']))] AS kv
         WHERE ${group} AND kv.2 != '' GROUP BY key, value ORDER BY n DESC LIMIT 6 BY key`,
        params,
      ),
      // One cause, several wordings: "card_declined: insufficient_funds", "...: expired_card".
      rows<{ message: string; n: number }>(`SELECT message, count() AS n FROM exceptions WHERE ${group} GROUP BY message ORDER BY n DESC LIMIT 10`, params),
      rows<Record<string, any>>(
        `SELECT ${ISO('timestamp')} AS at, service, operation, message, trace_id, span_id, source, ${USER} AS user
         FROM exceptions WHERE ${group} ORDER BY timestamp DESC LIMIT 50`,
        params,
      ),
      rows<{ status: string; updated_at: string }>(
        `SELECT status, ${ISO('updated_at')} AS updated_at FROM exception_status FINAL WHERE project_id = {project:String} AND fingerprint = {fp:String}`,
        params,
      ),
      // Each group seen in those traces, and how often it was where the failure started: an exception
      // with no failing child span. The others are the same failure passed up the call chain.
      rows<{ fingerprint: string; type: string; service: string; culprit: string; traces: number; first: number }>(
        `SELECT fingerprint, any(type) AS type, any(service) AS service, any(culprit) AS culprit, uniqExact(trace_id) AS traces, uniqExactIf(trace_id, origin) AS first
         FROM (
           SELECT trace_id, fingerprint, type, service, culprit,
                  NOT has(groupArray(parent_span_id) OVER (PARTITION BY trace_id), span_id) AS origin
           FROM exceptions WHERE ${scope} AND ${shared}
         ) GROUP BY fingerprint ORDER BY first DESC, traces DESC LIMIT 10`,
        params,
      ),
    ])
    if (!latest) throw fail(404, 'no such exception group')
    const lastAt = Date.parse(latest.at)
    const state = !status ? 'unresolved' : status.status === 'resolved' && lastAt > Date.parse(status.updated_at) ? 'regressed' : status.status
    const byTime = new Map(series.map((s) => [s.t, s.n]))
    const start = Math.floor(w.from / 1000 / step) * step
    const dimensions: Record<string, { value: string; n: number }[]> = {}
    for (const { key, value, n } of breakdown) {
      dimensions[key] ??= []
      dimensions[key].push({ value, n })
    }
    return {
      fingerprint: fp,
      ...latest,
      ...summary,
      status: state,
      status_changed_at: status?.updated_at ?? null,
      interval_seconds: step,
      series: Array.from({ length: Math.ceil((w.to / 1000 - start) / step) }, (_, i) => [start + i * step, byTime.get(start + i * step) ?? 0]),
      dimensions,
      messages,
      recent,
      // Itself included: how often this group comes first in its own traces.
      related,
    }
  })

  api.put<{ Params: { fingerprint: string } }>('/v1/exceptions/:fingerprint/status', async (req) => {
    const fp = parse(fingerprint, req.params.fingerprint)
    const { status } = parse(z.object({ status: z.enum(['unresolved', 'resolved', 'ignored']) }), req.body)
    const [seen] = await rows(`SELECT 1 FROM exceptions WHERE project_id = {project:String} AND fingerprint = {fp:String} LIMIT 1`, { project: req.project, fp })
    if (!seen) throw fail(404, 'no such exception group')
    const now = Date.now()
    await clickhouse.insert({ table: 'exception_status', values: [{ project_id: req.project, fingerprint: fp, status, updated_at: chTime(now) }], format: 'JSONEachRow' })
    return { fingerprint: fp, status, updated_at: new Date(now).toISOString() }
  })
}
