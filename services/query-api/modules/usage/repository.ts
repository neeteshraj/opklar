// How much a project sends, per day and per service, from the tables that hold it.
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'

type Day = { day: string; n: number }
type ByService = { service: string; n: number }

@Repository(DB)
export class UsageRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 20, output_format_json_quote_64bit_integers: 0 })
  }

  async daily(project: string, days: number) {
    const params = { project, days }
    const since = (column: string) => `${column} >= toStartOfDay(now()) - toIntervalDay({days:UInt16} - 1)`
    const perDay = (sql: string) => this.rows<Day>(sql, params)
    const [spans, logs, points, events, spanServices, logServices] = await Promise.all([
      perDay(`SELECT toString(toDate(minute)) AS day, sum(calls) AS n FROM span_metrics_1m WHERE project_id = {project:String} AND ${since('minute')} GROUP BY day ORDER BY day`),
      perDay(`SELECT toString(toDate(timestamp)) AS day, count() AS n FROM logs WHERE project_id = {project:String} AND ${since('timestamp')} GROUP BY day ORDER BY day`),
      perDay(`SELECT toString(toDate(timestamp)) AS day, count() AS n FROM metric_points WHERE project_id = {project:String} AND ${since('timestamp')} GROUP BY day ORDER BY day`),
      perDay(`SELECT toString(toDate(timestamp)) AS day, count() AS n FROM raw_events WHERE project_id = {project:String} AND ${since('timestamp')} GROUP BY day ORDER BY day`),
      this.rows<ByService>(`SELECT service, sum(calls) AS n FROM span_metrics_1m WHERE project_id = {project:String} AND ${since('minute')} GROUP BY service ORDER BY n DESC LIMIT 20`, params),
      this.rows<ByService>(`SELECT service, count() AS n FROM logs WHERE project_id = {project:String} AND ${since('timestamp')} GROUP BY service ORDER BY n DESC LIMIT 20`, params),
    ])
    return { spans, logs, points, events, spanServices, logServices }
  }
}
