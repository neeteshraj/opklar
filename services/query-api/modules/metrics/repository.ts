// Metric points: the catalog, the keys points carry, and per-bucket values for each kind of metric.
import { attributeFilters, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import type { Window } from '../../lib/http.ts'
import type { Kind, Meta, MetricQuery } from './schema.ts'

export type Labels = Record<string, string>
/** One bucket of one group. Histograms carry their bucket layout and counts; other kinds a value. */
export type PointRow = { bucket: number; labels: Labels; value?: number | null; b?: number[]; counts?: number[]; n?: number; s?: number }

@Repository(DB)
export class MetricRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0 })
  }

  catalog(project: string) {
    return this.rows<Meta & { last_seen: string }>(
      `SELECT metric, type, temporality, is_monotonic, unit, description, formatDateTime(last_seen, '%FT%TZ', 'UTC') AS last_seen
       FROM metric_catalog FINAL WHERE project_id = {project:String} ORDER BY metric LIMIT 5000`,
      { project },
    )
  }

  async meta(project: string, metric: string): Promise<Meta | undefined> {
    const [meta] = await this.rows<Meta>(
      `SELECT metric, type, temporality, is_monotonic, unit, description FROM metric_catalog FINAL
       WHERE project_id = {project:String} AND metric = {metric:String}`,
      { project, metric },
    )
    return meta
  }

  /** Attribute and resource keys the metric's points carry, with up to 25 values each, and its services. */
  attributes(project: string, metric: string, w: Window) {
    const params = { project, metric, from: w.from / 1000, to: w.to / 1000 }
    const scope = `project_id = {project:String} AND metric = {metric:String} AND timestamp >= toDateTime64({from:Float64}, 9, 'UTC') AND timestamp < toDateTime64({to:Float64}, 9, 'UTC')`
    return Promise.all([
      this.rows<{ key: string; values: string[]; source: string }>(
        `SELECT key, groupUniqArray(25)(v) AS values, any(source) AS source FROM (
           SELECT k AS key, attributes[k] AS v, 'attribute' AS source FROM metric_points ARRAY JOIN mapKeys(attributes) AS k WHERE ${scope}
           UNION ALL
           SELECT k AS key, resource[k] AS v, 'resource' AS source FROM metric_points ARRAY JOIN mapKeys(resource) AS k WHERE ${scope}
         ) GROUP BY key ORDER BY source, key LIMIT 200`,
        params,
      ),
      this.rows<{ service: string }>(`SELECT DISTINCT service FROM metric_points WHERE ${scope} LIMIT 200`, params),
    ])
  }

  /**
   * Values per bucket of `step` seconds, from `cut` on, per group. Reads from one step before the window,
   * so the first bucket's counters have a previous point to subtract.
   */
  async points(project: string, metric: string, kind: Kind, agg: string, q: MetricQuery, w: Window, step: number): Promise<PointRow[]> {
    const params: Record<string, unknown> = {
      project,
      metric,
      from: (w.from - step * 1000) / 1000,
      cut: Math.floor(w.from / 1000 / step) * step,
      to: w.to / 1000,
      step,
    }
    const conditions = [
      'project_id = {project:String}',
      'metric = {metric:String}',
      "timestamp >= toDateTime64({from:Float64}, 9, 'UTC') AND timestamp < toDateTime64({to:Float64}, 9, 'UTC')",
    ]
    if (q.service?.length) {
      conditions.push('service IN {services:Array(String)}')
      params.services = q.service
    }
    // "service:x" filters the service column; anything else an attribute or resource key.
    const where = q.where ?? []
    where.forEach((cond, i) => {
      if (!cond.startsWith('service:')) return
      params[`svc${i}`] = cond.slice('service:'.length)
      conditions.push(`service = {svc${i}:String}`)
    })
    conditions.push(...attributeFilters(where.filter((c) => !c.startsWith('service:')), params, 'w'))
    const groups = (q.group_by ?? []).map((g, i) => {
      params[`g${i}`] = g
      return { key: g, expr: g === 'service' ? 'service' : `if(mapContains(attributes, {g${i}:String}), attributes[{g${i}:String}], resource[{g${i}:String}])`, alias: `g${i}` }
    })
    const filter = conditions.join(' AND ')
    const gSelect = groups.map((g) => `${g.expr} AS ${g.alias}`).join(', ')
    const gList = groups.length ? `, ${groups.map((g) => g.alias).join(', ')}` : ''
    const bucket = `toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket`
    const window = 'OVER (PARTITION BY series ORDER BY timestamp ROWS BETWEEN 1 PRECEDING AND CURRENT ROW)'

    let rows: Record<string, any>[]
    if (kind === 'gauge' || kind === 'updown') {
      // Each series' last value in the bucket, then combined across series.
      rows = await this.rows(
        `SELECT bucket${gList}, ${agg}(v) AS value FROM (
           SELECT series, ${bucket}, argMax(value, timestamp) AS v${groups.map((g) => `, any(${g.expr}) AS ${g.alias}`).join('')}
           FROM metric_points WHERE ${filter} GROUP BY series, bucket)
         WHERE bucket >= {cut:UInt64} GROUP BY bucket${gList} ORDER BY bucket`,
        params,
      )
    } else if (kind === 'counter') {
      // Differences between consecutive points of a series; a drop means the counter restarted.
      rows = await this.rows(
        `SELECT bucket${gList}, ${agg === 'rate' ? 'sum(delta) / {step:UInt32}' : 'sum(delta)'} AS value FROM (
           SELECT ${bucket}${gSelect ? `, ${gSelect}` : ''},
                  if(temporality = 'delta', value, if(value < prev, value, value - prev)) AS delta
           FROM (SELECT timestamp, temporality, value, attributes, resource, service, lagInFrame(value, 1, value) ${window} AS prev
                 FROM metric_points WHERE ${filter}))
         WHERE bucket >= {cut:UInt64} GROUP BY bucket${gList} ORDER BY bucket`,
        params,
      )
    } else if (kind === 'histogram') {
      // Per bucket and bucket layout: the bucket counts, observations and sum added since the previous point.
      rows = await this.rows(
        `SELECT bucket${gList}, bounds AS b, sumForEach(dc) AS counts, sum(dn) AS n, sum(ds) AS s FROM (
           SELECT ${bucket}${gSelect ? `, ${gSelect}` : ''}, bounds,
                  if(temporality = 'delta' OR prev_b != bounds OR length(prev_c) != length(bucket_counts) OR count < prev_n, arrayMap(a -> toInt64(a), bucket_counts),
                     arrayMap((a, b) -> toInt64(a) - toInt64(b), bucket_counts, prev_c)) AS dc,
                  if(temporality = 'delta' OR count < prev_n, toInt64(count), toInt64(count) - toInt64(prev_n)) AS dn,
                  if(temporality = 'delta' OR count < prev_n, sum, sum - prev_s) AS ds
           FROM (SELECT timestamp, temporality, bounds, bucket_counts, count, sum, attributes, resource, service,
                        lagInFrame(bucket_counts, 1, bucket_counts) ${window} AS prev_c,
                        lagInFrame(bounds, 1, bounds) ${window} AS prev_b,
                        lagInFrame(count, 1, count) ${window} AS prev_n,
                        lagInFrame(sum, 1, sum) ${window} AS prev_s
                 FROM metric_points WHERE ${filter}))
         WHERE bucket >= {cut:UInt64} GROUP BY bucket${gList}, bounds ORDER BY bucket`,
        params,
      )
    } else {
      // Summaries carry their own quantiles: the one asked for, averaged across series.
      params.q = Number(agg.slice(1)) / 100
      rows = await this.rows(
        `SELECT bucket${gList}, avg(v) AS value FROM (
           SELECT ${bucket}${gSelect ? `, ${gSelect}` : ''}, quantile_values[indexOf(quantiles, {q:Float64})] AS v
           FROM metric_points WHERE ${filter} AND has(quantiles, {q:Float64}))
         WHERE bucket >= {cut:UInt64} GROUP BY bucket${gList} ORDER BY bucket`,
        params,
      )
    }
    return rows.map(({ bucket: b, ...r }) => {
      const labels = Object.fromEntries(groups.map((g) => [g.key, String(r[g.alias] ?? '')]))
      for (const g of groups) delete r[g.alias]
      return { bucket: Number(b), labels, ...r }
    })
  }
}
