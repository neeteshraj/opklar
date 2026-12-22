// Exception occurrences and the status people gave each group.
import { chTime, type Db, iso } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import type { Window } from '../../lib/http.ts'
import type { Decision, ExceptionFilters, ListQuery, SeriesQuery, Status } from './schema.ts'

const STATES: Record<ListQuery['status'], Status[]> = {
  open: ['unresolved', 'regressed'],
  resolved: ['resolved'],
  ignored: ['ignored'],
  all: ['unresolved', 'regressed', 'resolved', 'ignored'],
}
// The person affected, under either attribute name in use.
const USER = "coalesce(nullIf(attributes['enduser.id'], ''), attributes['user.id'])"
const SCOPE = "project_id = {project:String} AND timestamp >= toDateTime64({from:Float64}, 9, 'UTC') AND timestamp < toDateTime64({to:Float64}, 9, 'UTC')"
// A group's decided status, joined in. "regressed": resolved, then seen again afterwards.
const STATUS_JOIN = `LEFT JOIN (SELECT fingerprint, status, updated_at FROM exception_status FINAL WHERE project_id = {project:String}) st USING fingerprint`
const STATE = "multiIf(st.status = 'resolved' AND last_at > st.updated_at, 'regressed', st.status = '', 'unresolved', st.status)"
// An exception whose span has no failing child started the failure; the others passed it up the call chain.
const ORIGIN = "trace_id = '' OR NOT has(groupArray(parent_span_id) OVER (PARTITION BY trace_id), span_id)"
const bucketOf = 'toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32})))'

export type GroupRow = {
  fingerprint: string
  last_type: string
  last_message: string
  last_culprit: string
  services: string[]
  events: number
  users: number
  traced: number
  started: number
  last_seen: string
  state: Status
}

@Repository(DB)
export class ExceptionRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0 })
  }

  /** Groups in the window that match, most events first, with their status. */
  groups(project: string, w: Window, f: ListQuery) {
    const params: Record<string, unknown> = { project, from: w.from / 1000, to: w.to / 1000, states: STATES[f.status] }
    const conditions = [SCOPE]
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
    return this.rows<GroupRow>(
      `SELECT fingerprint, last_type, last_message, last_culprit, services, events, users, traced, started, last_at, ${iso('last_at')} AS last_seen, ${STATE} AS state
       FROM (
         SELECT fingerprint, argMax(type, timestamp) AS last_type, argMax(message, timestamp) AS last_message, argMax(culprit, timestamp) AS last_culprit,
                groupUniqArray(5)(service) AS services, count() AS events, uniqExactIf(${USER}, ${USER} != '') AS users, max(timestamp) AS last_at,
                uniqExactIf(trace_id, trace_id != '') AS traced, uniqExactIf(trace_id, origin AND trace_id != '') AS started
         FROM (
           -- Judged over every exception in the window, before filters drop the other services in a trace.
           SELECT *, ${ORIGIN} AS origin FROM exceptions WHERE ${SCOPE}
         )
         WHERE ${conditions.join(' AND ')} GROUP BY fingerprint ${f.origin ? 'HAVING started * 2 >= traced' : ''}
       ) AS g ${STATUS_JOIN}
       WHERE state IN {states:Array(String)}
       ORDER BY events DESC LIMIT 200`,
      params,
    )
  }

  /** When each group was first seen, across all retention. */
  firstSeen(project: string, fps: string[]) {
    return this.rows<{ fingerprint: string; first_seen: string }>(
      `SELECT fingerprint, ${iso('min(timestamp)')} AS first_seen FROM exceptions WHERE project_id = {project:String} AND fingerprint IN {fps:Array(String)} GROUP BY fingerprint`,
      { project, fps },
    )
  }

  /** Occurrences per bucket of `step` seconds, per group. */
  trends(project: string, fps: string[], w: Window, step: number) {
    return this.rows<{ fingerprint: string; t: number; n: number }>(
      `SELECT fingerprint, ${bucketOf} AS t, count() AS n
       FROM exceptions WHERE ${SCOPE} AND fingerprint IN {fps:Array(String)} GROUP BY fingerprint, t`,
      { project, fps, step, from: w.from / 1000, to: w.to / 1000 },
    )
  }

  /** Everything the group page shows. */
  async detail(project: string, fp: string, w: Window, step: number) {
    const params = { project, fp, from: w.from / 1000, to: w.to / 1000, step }
    const group = `${SCOPE} AND fingerprint = {fp:String}`
    // The traces this group appears in, to find what else failed in them and what failed first.
    const shared = `trace_id IN (SELECT DISTINCT trace_id FROM exceptions WHERE ${group} AND trace_id != '' LIMIT 1000)`
    const [[summary], [latest], series, breakdown, messages, recent, [status], related] = await Promise.all([
      this.rows(
        `SELECT count() AS events, uniqExactIf(${USER}, ${USER} != '') AS users, groupUniqArray(10)(service) AS services,
                ${iso('min(timestamp)')} AS first_in_range, ${iso('max(timestamp)')} AS last_seen, countIf(escaped) AS escaped
         FROM exceptions WHERE ${group}`,
        params,
      ),
      this.rows(
        `SELECT type, message, stacktrace, culprit, service, operation, trace_id, span_id, source, resource, ${iso('timestamp')} AS at,
                (SELECT ${iso('min(timestamp)')} FROM exceptions WHERE project_id = {project:String} AND fingerprint = {fp:String}) AS first_seen
         FROM exceptions WHERE project_id = {project:String} AND fingerprint = {fp:String} ORDER BY timestamp DESC LIMIT 1`,
        params,
      ),
      this.rows<{ t: number; n: number }>(`SELECT ${bucketOf} AS t, count() AS n FROM exceptions WHERE ${group} GROUP BY t ORDER BY t`, params),
      // Where it happens: which values of each dimension carry it, most first.
      this.rows<{ key: string; value: string; n: number }>(
        `SELECT kv.1 AS key, kv.2 AS value, count() AS n FROM exceptions
         ARRAY JOIN [('service', service), ('operation', operation), ('http.route', attributes['http.route']), ('browser', attributes['browser.name']),
                     ('service.version', resource['service.version']),
                     ('environment', coalesce(nullIf(resource['deployment.environment.name'], ''), resource['deployment.environment'])),
                     ('host', coalesce(nullIf(resource['k8s.pod.name'], ''), resource['host.name']))] AS kv
         WHERE ${group} AND kv.2 != '' GROUP BY key, value ORDER BY n DESC LIMIT 6 BY key`,
        params,
      ),
      // One cause, several wordings: "card_declined: insufficient_funds", "...: expired_card".
      this.rows<{ message: string; n: number }>(`SELECT message, count() AS n FROM exceptions WHERE ${group} GROUP BY message ORDER BY n DESC LIMIT 10`, params),
      this.rows(
        `SELECT ${iso('timestamp')} AS at, service, operation, message, trace_id, span_id, source, attributes['session.id'] AS session_id, ${USER} AS user
         FROM exceptions WHERE ${group} ORDER BY timestamp DESC LIMIT 50`,
        params,
      ),
      this.rows<{ status: Decision; updated_at: string }>(
        `SELECT status, ${iso('updated_at')} AS updated_at FROM exception_status FINAL WHERE project_id = {project:String} AND fingerprint = {fp:String}`,
        params,
      ),
      // Each group seen in those traces, and in how many of them it was where the failure started.
      this.rows<{ fingerprint: string; type: string; service: string; culprit: string; traces: number; first: number }>(
        `SELECT fingerprint, any(type) AS type, any(service) AS service, any(culprit) AS culprit, uniqExact(trace_id) AS traces, uniqExactIf(trace_id, origin) AS first
         FROM (
           SELECT trace_id, fingerprint, type, service, culprit,
                  NOT has(groupArray(parent_span_id) OVER (PARTITION BY trace_id), span_id) AS origin
           FROM exceptions WHERE ${SCOPE} AND ${shared}
         ) GROUP BY fingerprint ORDER BY first DESC, traces DESC LIMIT 10`,
        params,
      ),
    ])
    return { summary, latest, series, breakdown, messages, recent, status, related }
  }

  async exists(project: string, fp: string) {
    const [seen] = await this.rows(`SELECT 1 FROM exceptions WHERE project_id = {project:String} AND fingerprint = {fp:String} LIMIT 1`, { project, fp })
    return !!seen
  }

  async setStatus(project: string, fp: string, status: Decision, at: number) {
    await this.insert('exception_status', [{ project_id: project, fingerprint: fp, status, updated_at: chTime(at) }])
  }

  /** Conditions and parameters for exception filters; `origin` needs the trace-wide origin flag, computed over the window. */
  private filtered(project: string, w: Window, f: ExceptionFilters) {
    const params: Record<string, unknown> = { project, from: w.from / 1000, to: w.to / 1000 }
    const c = [SCOPE]
    if (f.service?.length) {
      c.push('service IN {services:Array(String)}')
      params.services = f.service
    }
    if (f.type) {
      c.push('type = {type:String}')
      params.type = f.type
    }
    if (f.fingerprint) {
      c.push('fingerprint = {fp:String}')
      params.fp = f.fingerprint
    }
    if (f.origin) c.push('origin')
    // Aliased: it is joined in newGroups, which ClickHouse only allows for a named subquery.
    const source = f.origin ? `(SELECT *, ${ORIGIN} AS origin FROM exceptions WHERE ${SCOPE}) AS x` : 'exceptions AS x'
    return { source, where: c.join(' AND '), params }
  }

  /** Occurrences per bucket of `step` seconds, per service, type or group. */
  series(project: string, w: Window, q: SeriesQuery, step: number) {
    const { source, where, params } = this.filtered(project, w, q)
    const label = q.group_by === 'group' ? "concat(any(type), ' in ', any(service))" : q.group_by ?? "''"
    const key = q.group_by === 'group' ? 'fingerprint' : q.group_by ?? "''"
    return this.rows<{ bucket: number; key: string; label: string; n: number }>(
      `SELECT ${bucketOf} AS bucket, ${key} AS key, ${label} AS label, count() AS n
       FROM ${source} WHERE ${where} GROUP BY bucket, key ORDER BY bucket`,
      { ...params, step },
    )
  }

  /** Groups seen in the window whose first occurrence ever (across retention) falls in it. */
  newGroups(project: string, w: Window, f: ExceptionFilters) {
    const { source, where, params } = this.filtered(project, w, f)
    // Aliases differ from column names: WHERE would otherwise read the aggregate.
    return this.rows<{ fingerprint: string; g_type: string; g_service: string; last_message: string; events: number; first_seen: string }>(
      `WITH firsts AS (
         SELECT fingerprint, min(timestamp) AS first FROM exceptions
         WHERE project_id = {project:String} AND fingerprint IN (SELECT fingerprint FROM ${source} WHERE ${where})
         GROUP BY fingerprint HAVING first >= toDateTime64({from:Float64}, 9, 'UTC'))
       SELECT fingerprint, any(type) AS g_type, any(service) AS g_service, argMax(message, timestamp) AS last_message, count() AS events,
              ${iso('any(first)')} AS first_seen
       FROM ${source} INNER JOIN firsts USING fingerprint
       WHERE ${where} GROUP BY fingerprint ORDER BY events DESC LIMIT 50`,
      params,
    )
  }

  /** Resolved groups seen again in the window. */
  async regressions(project: string, w: Window, f: ExceptionFilters) {
    const groups = await this.groups(project, w, { status: 'open', service: f.service, origin: f.origin })
    return groups.filter((g) => g.state === 'regressed' && (!f.type || g.last_type === f.type) && (!f.fingerprint || g.fingerprint === f.fingerprint))
  }
}
