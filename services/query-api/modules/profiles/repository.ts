// Profiles: which services sent which profile types, their stacks over a window, and those run under a trace's spans.
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import type { Window } from '../../lib/http.ts'
import { Repository } from '../../../shared/di.ts'

const WINDOW = 'at >= fromUnixTimestamp64Milli({from:Int64}) AND at < fromUnixTimestamp64Milli({to:Int64})'

@Repository(DB)
export class ProfileRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0, prefer_column_name_to_alias: 1 })
  }

  types(project: string, w: Window) {
    return this.rows<{ service: string; type: string; unit: string; total: number }>(
      `SELECT service, type, unit, sum(value) AS total FROM profile_samples
       WHERE project_id = {project:String} AND ${WINDOW}
       GROUP BY service, type, unit ORDER BY service, type LIMIT 1000`,
      { project, from: w.from, to: w.to },
    )
  }

  /** The window's heaviest distinct stacks of one service and type, optionally only those under some spans. */
  stacks(project: string, w: Window, service: string, type: string, spans: string[]) {
    return this.rows<{ stack: string[]; value: number; unit: string }>(
      `SELECT stack, sum(value) AS value, any(unit) AS unit FROM profile_samples
       WHERE project_id = {project:String} AND service = {service:String} AND type = {type:String} AND ${WINDOW}
         ${spans.length ? 'AND span_id IN {spans:Array(String)}' : ''}
       GROUP BY stack ORDER BY sum(value) DESC LIMIT 20000`,
      { project, from: w.from, to: w.to, service, type, spans },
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
