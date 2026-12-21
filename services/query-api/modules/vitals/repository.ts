// Core Web Vitals from real visits: the $web_vital events the browser scripts send.
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import type { Window } from '../../lib/http.ts'
import { Repository } from '../../../shared/di.ts'
import type { VitalsQuery } from '../dashboards/schema.ts'

const FROM = `FROM raw_events
  WHERE project_id = {project:String} AND event_name = '$web_vital'
    AND timestamp >= fromUnixTimestamp64Milli({from:Int64}) AND timestamp < fromUnixTimestamp64Milli({to:Int64})
    AND ({device:String} = '' OR JSONExtractString(properties, 'device') = {device:String})
    AND ({host:String} = '' OR JSONExtractString(properties, 'host') = {host:String})`
const METRIC = `JSONExtractString(properties, 'metric')`
const VALUE = `JSONExtractFloat(properties, 'value')`
const RATING = `JSONExtractString(properties, 'rating')`

export type Filter = { project: string; w: Window; device: string; host: string }
const params = (f: Filter) => ({ project: f.project, from: f.w.from, to: f.w.to, device: f.device, host: f.host })

@Repository(DB)
export class VitalsRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0 })
  }

  /** Per metric: the 75th percentile (what Google judges a page by), how many, and the share rated good or poor. */
  totals(f: Filter) {
    return this.rows<{ metric: string; p75: number; n: number; good: number; poor: number }>(
      `SELECT ${METRIC} AS metric, quantile(0.75)(${VALUE}) AS p75, count() AS n, countIf(${RATING} = 'good') / count() AS good, countIf(${RATING} = 'poor') / count() AS poor
       ${FROM} GROUP BY metric`,
      params(f),
    )
  }

  /** Per page and metric: the 75th percentile and how many. */
  pages(f: Filter) {
    return this.rows<{ page: string; metric: string; p75: number; n: number; poor: number }>(
      `SELECT JSONExtractString(properties, 'page') AS page, ${METRIC} AS metric, quantile(0.75)(${VALUE}) AS p75, count() AS n, countIf(${RATING} = 'poor') / count() AS poor
       ${FROM} GROUP BY page, metric ORDER BY n DESC LIMIT 2000`,
      params(f),
    )
  }

  /** Each metric's 75th percentile over time. */
  series(f: Filter, step: number) {
    return this.rows<{ t: number; metric: string; p75: number; n: number }>(
      `SELECT toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS t, ${METRIC} AS metric, quantile(0.75)(${VALUE}) AS p75, count() AS n
       ${FROM} GROUP BY t, metric ORDER BY t`,
      { ...params(f), step },
    )
  }

  /** One metric over time, by page or device or not at all: a percentile of visits, or the share rated poor. */
  seriesOf(project: string, q: VitalsQuery, w: Window, step: number) {
    const stat = q.stat === 'poor_share' ? `countIf(${RATING} = 'poor') / count()` : `quantile(${{ p50: 0.5, p75: 0.75, p90: 0.9 }[q.stat]})(${VALUE})`
    const group = q.group_by === 'page' ? `JSONExtractString(properties, 'page')` : q.group_by === 'device' ? `JSONExtractString(properties, 'device')` : `''`
    return this.rows<{ bucket: number; label: string; v: number; n: number }>(
      `SELECT toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket, ${group} AS label, ${stat} AS v, count() AS n
       ${FROM} AND ${METRIC} = {metric:String} AND ({page:String} = '' OR JSONExtractString(properties, 'page') = {page:String})
       GROUP BY bucket, label ORDER BY bucket`,
      { project, from: w.from, to: w.to, device: q.device ?? '', host: q.host ?? '', metric: q.metric, page: q.page ?? '', step },
    )
  }

  /** The sites that send, to choose between. */
  hosts(project: string, w: Window) {
    return this.rows<{ host: string; n: number }>(
      `SELECT JSONExtractString(properties, 'host') AS host, count() AS n ${FROM} GROUP BY host ORDER BY n DESC LIMIT 50`,
      { project, from: w.from, to: w.to, device: '', host: '' },
    )
  }
}
