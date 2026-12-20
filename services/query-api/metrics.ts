// Metrics: the catalog, attribute keys, and time series queries for every metric type.
import type { ClickHouseClient } from '@clickhouse/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { histogramQuantile } from '../shared/metric.ts'
import { fail, problems } from './errors.ts'

const HOUR = 3_600_000
const time = z.iso.datetime({ offset: true }).transform((t) => Date.parse(t))
const repeated = <T extends z.ZodType>(item: T) => z.union([item.transform((v) => [v]), z.array(item)])
const key = z.string().min(1).max(256)

const windowSchema = z
  .object({ from: time.optional(), to: time.optional() })
  .transform((w) => ({ to: w.to ?? Date.now(), from: w.from ?? (w.to ?? Date.now()) - HOUR }))
  .refine((w) => w.from < w.to, { path: ['from'], message: 'must be before to' })
  .refine((w) => w.to - w.from <= 30 * 24 * HOUR, { path: ['from'], message: 'metrics are kept for 30 days' })

const AGGS = {
  gauge: ['avg', 'sum', 'min', 'max'],
  updown: ['sum', 'avg', 'min', 'max'],
  counter: ['rate', 'increase'],
  histogram: ['p50', 'p90', 'p95', 'p99', 'avg', 'rate'],
  summary: ['p50', 'p90', 'p95', 'p99'],
} as const
type Kind = keyof typeof AGGS

const STEPS = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21_600, 43_200, 86_400]

const querySchema = z.object({
  agg: z.string().optional(),
  // Attribute keys (span or resource) to split by; "service" splits by service.
  group_by: repeated(key).pipe(z.array(key).max(4)).optional(),
  where: repeated(z.string().max(1024).regex(/^[^:]+:/, 'must look like key:value')).pipe(z.array(z.string()).max(10)).optional(),
  service: repeated(key).optional(),
  step: z.coerce.number().int().min(10).max(86_400).optional(),
})

type Meta = { metric: string; type: string; temporality: string; is_monotonic: boolean; unit: string; description: string }
const kindOf = (m: Meta): Kind =>
  m.type === 'histogram' ? 'histogram' : m.type === 'summary' ? 'summary' : m.type === 'sum' ? (m.is_monotonic ? 'counter' : 'updown') : 'gauge'

export type MetricQuery = z.infer<typeof querySchema>
export type MetricWindow = { from: number; to: number }

/** The metric query behind /v1/metrics/:metric/query, also used to evaluate alert rules. */
export function createMetricQuery(clickhouse: ClickHouseClient) {
  const rows = async <T>(query: string, query_params: Record<string, unknown>) =>
    (
      await clickhouse.query({
        query,
        query_params,
        format: 'JSONEachRow',
        clickhouse_settings: { max_execution_time: 30, output_format_json_quote_64bit_integers: 0 },
      })
    ).json<T>()
  const parse = <T extends z.ZodType>(schema: T, input: unknown): z.infer<T> => {
    const result = schema.safeParse(input)
    if (!result.success) throw fail(400, problems(result.error))
    return result.data
  }
  const metaOf = async (project: string, metric: string) => {
    const [meta] = await rows<Meta>(
      `SELECT metric, type, temporality, is_monotonic, unit, description FROM metric_catalog FINAL
       WHERE project_id = {project:String} AND metric = {metric:String}`,
      { project, metric },
    )
    if (!meta) throw fail(404, 'no data for this metric in the last 30 days')
    return meta
  }

  const query = async (project: string, metric: string, q: MetricQuery, w: MetricWindow) => {
    const meta = await metaOf(project, metric)
    const kind = kindOf(meta)
    const agg = q.agg ?? AGGS[kind][0]
    if (!(AGGS[kind] as readonly string[]).includes(agg)) throw fail(400, `agg must be one of ${AGGS[kind].join(', ')} for this ${kind}`)
    const step = q.step ?? STEPS.find((s) => (w.to - w.from) / 1000 / s <= 150) ?? 86_400

    const params: Record<string, unknown> = {
      project,
      metric,
      // One step earlier, so the first bucket's counters have a previous point to subtract.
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
    q.where?.forEach((cond, i) => {
      const colon = cond.indexOf(':')
      params[`wk${i}`] = cond.slice(0, colon)
      params[`wv${i}`] = cond.slice(colon + 1)
      conditions.push(
        cond.startsWith('service:')
          ? `service = {wv${i}:String}`
          : `(attributes[{wk${i}:String}] = {wv${i}:String} OR resource[{wk${i}:String}] = {wv${i}:String})`,
      )
    })
    const groups = (q.group_by ?? []).map((g, i) => {
      params[`g${i}`] = g
      return { key: g, expr: g === 'service' ? 'service' : `if(mapContains(attributes, {g${i}:String}), attributes[{g${i}:String}], resource[{g${i}:String}])`, alias: `g${i}` }
    })
    const where = conditions.join(' AND ')
    const gSelect = groups.map((g) => `${g.expr} AS ${g.alias}`).join(', ')
    const gNames = groups.map((g) => g.alias)
    const gList = gNames.length ? `, ${gNames.join(', ')}` : ''
    const bucket = `toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket`
    const window = 'OVER (PARTITION BY series ORDER BY timestamp ROWS BETWEEN 1 PRECEDING AND CURRENT ROW)'

    let points: Record<string, any>[]
    if (kind === 'gauge' || kind === 'updown') {
      // Each series' last value in the bucket, then combined across series.
      points = await rows(
        `SELECT bucket${gList}, ${agg}(v) AS value FROM (
           SELECT series, ${bucket}, argMax(value, timestamp) AS v${gNames.map((g, i) => `, any(${groups[i]!.expr}) AS ${g}`).join('')}
           FROM metric_points WHERE ${where} GROUP BY series, bucket)
         WHERE bucket >= {cut:UInt64} GROUP BY bucket${gList} ORDER BY bucket`,
        params,
      )
    } else if (kind === 'counter') {
      // Differences between consecutive points of a series; a drop means the counter restarted.
      points = await rows(
        `SELECT bucket${gList}, ${agg === 'rate' ? 'sum(delta) / {step:UInt32}' : 'sum(delta)'} AS value FROM (
           SELECT ${bucket}${gSelect ? `, ${gSelect}` : ''},
                  if(temporality = 'delta', value, if(value < prev, value, value - prev)) AS delta
           FROM (SELECT timestamp, temporality, value, attributes, resource, service, lagInFrame(value, 1, value) ${window} AS prev
                 FROM metric_points WHERE ${where}))
         WHERE bucket >= {cut:UInt64} GROUP BY bucket${gList} ORDER BY bucket`,
        params,
      )
    } else if (kind === 'histogram') {
      const raw = await rows<Record<string, any>>(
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
                 FROM metric_points WHERE ${where}))
         WHERE bucket >= {cut:UInt64} GROUP BY bucket${gList}, bounds ORDER BY bucket`,
        params,
      )
      // Counts add up only between identical bucket layouts. Where series in one bucket disagree (an SDK
      // upgrade or a changed view), quantiles come from the layout holding the most observations; avg and
      // rate still count them all.
      // ponytail: picks one layout instead of re-binning; merge layouts if mixed fleets become common.
      const merged = new Map<string, Record<string, any>>()
      for (const r of raw) {
        const id = [r.bucket, ...gNames.map((g) => r[g])].join('\u0000')
        const seen = merged.get(id)
        if (!seen) merged.set(id, { ...r })
        else {
          if (r.n > seen.top) Object.assign(seen, { b: r.b, counts: r.counts, top: r.n })
          seen.n += r.n
          seen.s += r.s
        }
        merged.get(id)!.top ??= r.n
      }
      points = [...merged.values()].map((r) => ({
        ...r,
        value:
          agg === 'avg' ? (r.n ? r.s / r.n : null) : agg === 'rate' ? r.n / step : histogramQuantile(Number(agg.slice(1)) / 100, r.b, r.counts),
      }))
    } else {
      params.q = Number(agg.slice(1)) / 100
      points = await rows(
        `SELECT bucket${gList}, avg(v) AS value FROM (
           SELECT ${bucket}${gSelect ? `, ${gSelect}` : ''}, quantile_values[indexOf(quantiles, {q:Float64})] AS v
           FROM metric_points WHERE ${where} AND has(quantiles, {q:Float64}))
         WHERE bucket >= {cut:UInt64} GROUP BY bucket${gList} ORDER BY bucket`,
        params,
      )
    }

    // Group rows into series, largest first, at most 30.
    const series = new Map<string, { labels: Record<string, string>; points: [number, number | null][]; total: number }>()
    for (const p of points) {
      const labels = Object.fromEntries(groups.map((g) => [g.key, String(p[g.alias] ?? '')]))
      const id = JSON.stringify(labels)
      const s = series.get(id) ?? { labels, points: [], total: 0 }
      const v = p.value === null || Number.isNaN(Number(p.value)) ? null : Number(p.value)
      s.points.push([Number(p.bucket), v])
      s.total += Math.abs(v ?? 0)
      series.set(id, s)
    }
    const sorted = [...series.values()].sort((a, b) => b.total - a.total)
    return {
      metric: meta.metric,
      type: meta.type,
      kind,
      unit: meta.unit,
      description: meta.description,
      agg,
      aggregations: AGGS[kind],
      interval_seconds: step,
      truncated: sorted.length > 30,
      series: sorted.slice(0, 30).map(({ labels, points: p }) => ({ labels, points: p })),
    }
  }
  return { rows, parse, metaOf, query }
}

export function registerMetrics(api: FastifyInstance, clickhouse: ClickHouseClient) {
  const { rows, parse, query } = createMetricQuery(clickhouse)

  api.get('/v1/metrics', async (req) => {
    const metrics = await rows<Meta & { last_seen: string }>(
      `SELECT metric, type, temporality, is_monotonic, unit, description, formatDateTime(last_seen, '%FT%TZ', 'UTC') AS last_seen
       FROM metric_catalog FINAL WHERE project_id = {project:String} ORDER BY metric LIMIT 5000`,
      { project: req.project },
    )
    return { metrics: metrics.map((m) => ({ ...m, kind: kindOf(m), aggregations: AGGS[kindOf(m)] })) }
  })

  // Keys a metric's points carry, with some of their values: what can be grouped and filtered on.
  api.get<{ Params: { metric: string } }>('/v1/metrics/:metric/attributes', async (req) => {
    const w = parse(windowSchema, req.query)
    const params = { project: req.project, metric: req.params.metric, from: w.from / 1000, to: w.to / 1000 }
    const scope = `project_id = {project:String} AND metric = {metric:String} AND timestamp >= toDateTime64({from:Float64}, 9, 'UTC') AND timestamp < toDateTime64({to:Float64}, 9, 'UTC')`
    const [attrs, services] = await Promise.all([
      rows<{ key: string; values: string[]; source: string }>(
        `SELECT key, groupUniqArray(25)(v) AS values, any(source) AS source FROM (
           SELECT k AS key, attributes[k] AS v, 'attribute' AS source FROM metric_points ARRAY JOIN mapKeys(attributes) AS k WHERE ${scope}
           UNION ALL
           SELECT k AS key, resource[k] AS v, 'resource' AS source FROM metric_points ARRAY JOIN mapKeys(resource) AS k WHERE ${scope}
         ) GROUP BY key ORDER BY source, key LIMIT 200`,
        params,
      ),
      rows<{ service: string }>(`SELECT DISTINCT service FROM metric_points WHERE ${scope} LIMIT 200`, params),
    ])
    return { keys: [{ key: 'service', values: services.map((s) => s.service), source: 'service' }, ...attrs] }
  })

  api.get<{ Params: { metric: string } }>('/v1/metrics/:metric/query', (req) =>
    query(req.project, req.params.metric, parse(querySchema, req.query), parse(windowSchema, req.query)),
  )
}
