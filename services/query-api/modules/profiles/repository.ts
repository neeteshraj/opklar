// Profiles: which services sent which profile types, their stacks over a window, and those run under a trace's spans.
import { type Db, stepOf } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import type { Window } from '../../lib/http.ts'
import { Repository } from '../../../shared/di.ts'

/**
 * SQL: by how many a sum over profiles is divided. Memory in use and goroutines are how things stood at each one, and
 * their mean is meant; time spent and memory allocated add up.
 */
const uploads = (type: string) => `if(match(${type}, '^(inuse_|goroutine)'), uniqExact(at), 1)`
const WINDOW = 'at >= fromUnixTimestamp64Milli({from:Int64}) AND at < fromUnixTimestamp64Milli({to:Int64})'

@Repository(DB)
export class ProfileRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0, prefer_column_name_to_alias: 1 })
  }

  types(project: string, w: Window) {
    return this.rows<{ service: string; type: string; unit: string; total: number }>(
      `SELECT service, type, unit, sum(value) / ${uploads('type')} AS total FROM profile_samples
       WHERE project_id = {project:String} AND ${WINDOW}
       GROUP BY service, type, unit ORDER BY service, type LIMIT 1000`,
      { project, from: w.from, to: w.to },
    )
  }

  /** The window's heaviest distinct stacks of one service and type, optionally only those under some spans. */
  stacks(project: string, w: Window, service: string, type: string, spans: string[]) {
    const scope = `project_id = {project:String} AND service = {service:String} AND type = {type:String} AND ${WINDOW}`
    return this.rows<{ stack: string[]; value: number; unit: string }>(
      `SELECT stack, sum(value) / (SELECT ${uploads('{type:String}')} FROM profile_samples WHERE ${scope}) AS value, any(unit) AS unit FROM profile_samples
       WHERE ${scope}
         ${spans.length ? 'AND span_id IN {spans:Array(String)}' : ''}
       GROUP BY stack ORDER BY sum(value) DESC LIMIT 20000`,
      { project, from: w.from, to: w.to, service, type, spans },
    )
  }

  /**
   * One function's share of the whole per bucket (its stacks: any frame for total, the leaf for self), or the
   * amount: CPU time in ms, else the profile's own unit.
   */
  series(project: string, q: { service: string; type: string; function?: string; measure: string }, w: Window, step: number, origin: number) {
    const fn = q.function ?? ''
    const amount = fn ? 'sumIf(value, has(stack, {fn:String}))' : 'sum(value)'
    const v =
      q.measure === 'value' || !fn
        ? `${amount} / if(any(unit) = 'nanoseconds', 1e6, 1) / ${uploads('{type:String}')}`
        : `${q.measure === 'self_share' ? 'sumIf(value, stack[length(stack)] = {fn:String})' : amount} / sum(value)`
    return this.rows<{ bucket: number; v: number; unit: string }>(
      `SELECT ${stepOf('toUnixTimestamp64Milli(at)')} AS bucket, ${v} AS v, any(unit) AS unit
       FROM profile_samples
       WHERE project_id = {project:String} AND service = {service:String} AND type = {type:String} AND ${WINDOW}
       GROUP BY bucket HAVING sum(value) > 0 ORDER BY bucket`,
      { project, from: w.from, to: w.to, service: q.service, type: q.type, fn, step, origin },
    )
  }

  /** What was profiled under a trace's spans: per service and type, the spans and their total. */
  byTrace(project: string, trace: string) {
    return this.rows<{ service: string; type: string; unit: string; value: number; spans: string[]; from: string; to: string }>(
      `SELECT service, type, unit, sum(value) AS value, groupUniqArray(100)(span_id) AS spans,
              formatDateTime(min(at), '%FT%T.%fZ', 'UTC') AS from, formatDateTime(max(at) + toIntervalMillisecond(max(duration_ms)), '%FT%T.%fZ', 'UTC') AS to
       FROM profile_samples
       WHERE project_id = {project:String} AND span_id != ''
         AND span_id IN (SELECT span_id FROM spans WHERE project_id = {project:String} AND trace_id = {trace:String})
       GROUP BY service, type, unit ORDER BY service, type`,
      { project, trace },
    )
  }
}
