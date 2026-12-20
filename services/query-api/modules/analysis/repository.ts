// Funnels and retention, counting people: anonymous visitors are followed into their user ids.
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import { type FunnelQuery, type RetentionQuery, UNITS } from './schema.ts'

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
