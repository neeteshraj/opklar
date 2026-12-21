// Funnels and retention, counting people: anonymous visitors are followed into their user ids.
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import { ENTRY } from '../traces/repository.ts'
import { type DropoffQuery, type FunnelQuery, type RetentionQuery, UNITS } from './schema.ts'

// Each event's person: its user_id, else the user its anonymous_id was last linked to, else the anonymous_id.
const PEOPLE = `
  ids AS (SELECT anonymous_id, argMax(user_id, seen_at) AS linked FROM identities
          WHERE project_id = {project:String} GROUP BY anonymous_id),
  events AS (SELECT e.event_name AS event_name, e.timestamp AS timestamp,
                    if(e.user_id != '', e.user_id, if(ids.linked != '', ids.linked, e.anonymous_id)) AS person
             FROM raw_events AS e LEFT JOIN ids ON e.anonymous_id = ids.anonymous_id
             WHERE e.project_id = {project:String} AND (e.user_id != '' OR e.anonymous_id != ''))`

@Repository(DB)
export class AnalysisRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 20, prefer_column_name_to_alias: 1 })
  }

  /** People by the furthest step they reached. windowFunnel: steps 1..k in order, all within `window` of step 1. */
  funnelLevels(project: string, q: FunnelQuery) {
    return this.rows<{ level: number; people: string }>(
      `WITH ${PEOPLE}
       SELECT level, toUInt64(count()) AS people FROM (
         SELECT person, windowFunnel({window:UInt64})(toDateTime(timestamp), ${q.steps.map((_, i) => `event_name = {s${i}:String}`).join(', ')}) AS level
         FROM events
         WHERE event_name IN {steps:Array(String)}
           AND timestamp >= toDateTime64({from:Float64}, 3, 'UTC') AND timestamp < toDateTime64({to:Float64}, 3, 'UTC')
         GROUP BY person)
       WHERE level > 0 GROUP BY level`,
      { project, steps: q.steps, window: q.window, from: q.from / 1000, to: q.to / 1000, ...Object.fromEntries(q.steps.map((s, i) => [`s${i}`, s])) },
    )
  }

  /**
   * Those who reached step k and stopped, beside those who went on: who of each hit failed requests and
   * exceptions in the range, how slow their requests were, and which errors and operations most set them apart.
   * A person's requests are the entry spans tagged with their id (enduser.id or user.id).
   * ponytail: the whole range, not each person's own funnel window; per-person windows if the range is long.
   */
  dropoff(project: string, q: DropoffQuery) {
    const params = { project, steps: q.steps, window: q.window, k: q.step, from: q.from / 1000, to: q.to / 1000, ...Object.fromEntries(q.steps.map((s, i) => [`s${i}`, s])) }
    const groups = `${PEOPLE},
      groups AS (SELECT person, level > {k:UInt32} AS went_on FROM (
        SELECT person, windowFunnel({window:UInt64})(toDateTime(timestamp), ${q.steps.map((_, i) => `event_name = {s${i}:String}`).join(', ')}) AS level
        FROM events WHERE event_name IN {steps:Array(String)}
          AND timestamp >= toDateTime64({from:Float64}, 3, 'UTC') AND timestamp < toDateTime64({to:Float64}, 3, 'UTC')
        GROUP BY person) WHERE level >= {k:UInt32})`
    const spans = (where: string) =>
      `(SELECT enduser_id AS person, service, name, status_code, duration_ns FROM spans
        WHERE project_id = {project:String} AND timestamp >= toDateTime64({from:Float64}, 9, 'UTC') AND timestamp < toDateTime64({to:Float64}, 9, 'UTC')
          AND ${ENTRY} AND enduser_id IN (SELECT person FROM groups) ${where})`
    const exceptions = `(SELECT coalesce(nullIf(attributes['enduser.id'], ''), attributes['user.id']) AS person, type, toString(fingerprint) AS fingerprint, service FROM exceptions
        WHERE project_id = {project:String} AND timestamp >= toDateTime64({from:Float64}, 9, 'UTC') AND timestamp < toDateTime64({to:Float64}, 9, 'UTC')
          AND coalesce(nullIf(attributes['enduser.id'], ''), attributes['user.id']) IN (SELECT person FROM groups))`
    return Promise.all([
      this.rows<{ went_on: number; people: string; traced: string; failed: string; excepted: string; p95: number }>(
        `WITH ${groups},
           req AS (SELECT person, count() AS n, countIf(status_code = 2) AS bad, quantile(0.95)(duration_ns) AS p95 FROM ${spans('')} GROUP BY person),
           exc AS (SELECT person, count() AS n FROM ${exceptions} GROUP BY person)
         SELECT g.went_on AS went_on, toUInt64(count()) AS people, toUInt64(countIf(req.n > 0)) AS traced, toUInt64(countIf(req.bad > 0)) AS failed,
                toUInt64(countIf(exc.n > 0)) AS excepted, quantileIf(0.5)(req.p95, req.n > 0) AS p95
         FROM groups AS g LEFT JOIN req ON req.person = g.person LEFT JOIN exc ON exc.person = g.person
         GROUP BY went_on`,
        params,
      ),
      this.rows<{ type: string; fingerprint: string; service: string; gone: string; kept: string }>(
        `WITH ${groups}
         SELECT e.type AS type, any(e.fingerprint) AS fingerprint, any(e.service) AS service,
                toUInt64(uniqExactIf(e.person, NOT g.went_on)) AS gone, toUInt64(uniqExactIf(e.person, g.went_on)) AS kept
         FROM ${exceptions} AS e INNER JOIN groups AS g ON g.person = e.person
         GROUP BY type ORDER BY gone DESC, kept ASC LIMIT 8`,
        params,
      ),
      this.rows<{ service: string; name: string; gone: string; kept: string }>(
        `WITH ${groups}
         SELECT s.service AS service, s.name AS name,
                toUInt64(uniqExactIf(s.person, NOT g.went_on)) AS gone, toUInt64(uniqExactIf(s.person, g.went_on)) AS kept
         FROM ${spans('AND status_code = 2')} AS s INNER JOIN groups AS g ON g.person = s.person
         GROUP BY service, name ORDER BY gone DESC, kept ASC LIMIT 8`,
        params,
      ),
      this.rows<{ service: string; name: string; gone_p95: number; kept_p95: number; gone_n: string }>(
        `WITH ${groups}
         SELECT s.service AS service, s.name AS name, quantileIf(0.95)(s.duration_ns, NOT g.went_on) AS gone_p95, quantileIf(0.95)(s.duration_ns, g.went_on) AS kept_p95,
                toUInt64(countIf(NOT g.went_on)) AS gone_n
         FROM ${spans('')} AS s INNER JOIN groups AS g ON g.person = s.person
         GROUP BY service, name HAVING gone_n >= 3 AND countIf(g.went_on) >= 3
         ORDER BY gone_p95 / greatest(kept_p95, 1) DESC LIMIT 8`,
        params,
      ),
    ])
  }

  /** Cohort sizes, and how many of each came back in each later period. A cohort: everyone whose first start_event fell in it. */
  retention(project: string, q: RetentionQuery) {
    const unit = UNITS[q.unit]
    const params = { project, start: q.start_event, back: q.return_event, periods: q.periods, from: q.from / 1000, to: q.to / 1000 }
    const starts = `starts AS (SELECT person, ${unit.start}(min(timestamp)) AS cohort FROM events
                     WHERE event_name = {start:String} GROUP BY person
                     HAVING min(timestamp) >= toDateTime64({from:Float64}, 3, 'UTC') AND min(timestamp) < toDateTime64({to:Float64}, 3, 'UTC'))`
    return Promise.all([
      this.rows<{ cohort: string; people: string }>(
        `WITH ${PEOPLE}, ${starts}
         SELECT formatDateTime(cohort, '%F') AS cohort, toUInt64(count()) AS people FROM starts GROUP BY cohort ORDER BY cohort`,
        params,
      ),
      this.rows<{ cohort: string; period: number; people: string }>(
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
  }
}
