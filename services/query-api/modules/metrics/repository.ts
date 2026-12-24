// Metric points: the catalog, the keys points carry, and per-bucket values for each kind of metric.
import { added, attributeFilters, BEFORE_SECONDS, before, COPY, type Db, SINCE } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import { formerly } from '../../../shared/names.ts'
import type { Window } from '../../lib/http.ts'
import type { Kind, Meta, MetricQuery } from './schema.ts'

export type Labels = Record<string, string>
/** One bucket of one group. Histograms carry their bucket layout and counts; other kinds a value. */
export type PointRow = { bucket: number; labels: Labels; value?: number | null; b?: number[]; counts?: number[]; n?: number; s?: number }

/** The names a metric is stored under: Opklar's own had a former one, and a chart or an alert runs on across the change, by either. */
export function metricNames(metric: string) {
  const name = metric.replace(/^oriel\./, 'opklar.')
  return name.startsWith('opklar.') ? [name, formerly(name)] : [metric]
}

/** A catalog with each metric once, by its present name, as it was last reported. */
export const byPresentName = <M extends { metric: string; last_seen: string }>(rows: M[]) =>
  [...new Map([...rows].sort((a, b) => a.last_seen.localeCompare(b.last_seen)).map((m) => [metricNames(m.metric)[0]!, m]))]
    .map(([metric, m]) => ({ ...m, metric }))
    .sort((a, b) => (a.metric < b.metric ? -1 : 1))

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
       WHERE project_id = {project:String} AND metric IN {metrics:Array(String)} ORDER BY last_seen DESC LIMIT 1`,
      { project, metrics: metricNames(metric) },
    )
    return meta
  }

  /** Attribute and resource keys the metric's points carry, with up to 25 values each, and its services. */
  attributes(project: string, metric: string, w: Window) {
    const params = { project, metrics: metricNames(metric), from: w.from / 1000, to: w.to / 1000 }
    const scope = `project_id = {project:String} AND metric IN {metrics:Array(String)} AND timestamp >= toDateTime64({from:Float64}, 9, 'UTC') AND timestamp < toDateTime64({to:Float64}, 9, 'UTC')`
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
   * Values per bucket of `step` seconds, from `cut` on, per group. What a counter added between two points is shared
   * out over the buckets by the seconds between them that each has, so a steady counter is a flat line however its
   * points fall, and what the buckets add up to is what was counted.
   */
  async points(project: string, metric: string, kind: Kind, agg: string, q: MetricQuery, w: Window, step: number): Promise<PointRow[]> {
    const params: Record<string, unknown> = {
      project,
      metrics: metricNames(metric),
      from: w.from / 1000 - Math.max(step, BEFORE_SECONDS),
      cut: Math.floor(w.from / 1000 / step) * step,
      to: w.to / 1000,
      step,
    }
    const conditions = [
      'project_id = {project:String}',
      'metric IN {metrics:Array(String)}',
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
    const bucket = 'toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket'
    // The points once for each bucket between the one before (`since`) and them (`till`), with the part of that time in it.
    const spread = (columns: string) => `(
      SELECT *, toFloat64(intDiv(till, {step:UInt32}) - nth) * {step:UInt32} AS bucket,
             if(since < till, (least(till, bucket + {step:UInt32}) - greatest(since, bucket)) / (till - since), 1) AS part
      FROM (SELECT ${columns}, toFloat64(timestamp) AS till, toFloat64(${SINCE}) AS since, ${COPY} AS copy FROM metric_points WHERE ${filter})
      ARRAY JOIN range(toUInt32(intDiv(till, {step:UInt32}) - intDiv(since, {step:UInt32})) + 1) AS nth
      WHERE part > 0 AND NOT copy AND bucket >= {cut:UInt64})`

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
    } else if (kind === 'counter' || agg === 'rate') {
      // A histogram's rate is that of its count. Per second of the bucket's time that is known: up to its end, or up to the
      // last point where the next one may still come.
      const seconds = 'least(if(last + every < ended, ended, last), ended) - bucket'
      rows = await this.rows(
        `SELECT bucket${gList}, sum(${agg === 'rate' ? `more / (${seconds})` : 'more'}) AS value FROM (
           SELECT bucket${gList}, sum(added * part) AS more, max(till) AS last, argMax(till - since, till) AS every, least(bucket + {step:UInt32}, {to:Float64}) AS ended
           FROM ${spread(`series${gSelect ? `, ${gSelect}` : ''}, ${added(kind === 'counter' ? 'value' : 'toFloat64(count)')} AS added`)}
           GROUP BY series, bucket${gList})
         GROUP BY bucket${gList} ORDER BY bucket`,
        params,
      )
    } else if (kind === 'histogram') {
      // Per bucket and bucket layout: the bucket counts, observations and sum added since the previous point.
      const again = "temporality = 'delta' OR count < prev_n"
      rows = await this.rows(
        `SELECT bucket${gList}, bounds AS b, sumForEach(arrayMap(c -> c * part, dc)) AS counts, sum(dn * part) AS n, sum(ds * part) AS s
         FROM ${spread(`bounds${gSelect ? `, ${gSelect}` : ''}, ${before('bucket_counts', '[]')} AS prev_c, ${before('bounds', '[]')} AS prev_b, ${before('count', '0')} AS prev_n, ${before('sum', '0')} AS prev_s,
                  if(${again} OR prev_b != bounds OR length(prev_c) != length(bucket_counts), arrayMap(a -> toFloat64(a), bucket_counts), arrayMap((a, b) -> toFloat64(a) - toFloat64(b), bucket_counts, prev_c)) AS dc,
                  if(${again}, toFloat64(count), toFloat64(count) - toFloat64(prev_n)) AS dn, if(${again}, sum, sum - prev_s) AS ds`)}
         GROUP BY bucket${gList}, bounds ORDER BY bucket`,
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
