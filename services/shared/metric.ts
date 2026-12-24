import { createHash } from 'node:crypto'
import { z } from 'zod'
import { flatten, type KeyValue, nanosOf, nanoTime } from './span.ts'

const nano = z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{9}$/)

/** One metric data point as stored. Gauges and sums use `value`; histograms and summaries the rest. */
export const metricSchema = z.object({
  project_id: z.string().min(1).max(128),
  metric: z.string().min(1, 'must not be empty').max(256),
  type: z.enum(['gauge', 'sum', 'histogram', 'summary']),
  temporality: z.enum(['cumulative', 'delta', 'unspecified']),
  is_monotonic: z.boolean(),
  unit: z.string().max(64),
  description: z.string().max(1024),
  service: z.string().min(1).max(256),
  series: z.string().regex(/^[0-9a-f]{16}$/),
  timestamp: nano,
  start_timestamp: nano,
  attributes: z.record(z.string(), z.string()),
  resource: z.record(z.string(), z.string()),
  value: z.number(),
  count: z.number().nonnegative(),
  sum: z.number(),
  min: z.number().nullable(),
  max: z.number().nullable(),
  bounds: z.array(z.number()),
  bucket_counts: z.array(z.number().nonnegative()),
  quantiles: z.array(z.number()),
  quantile_values: z.array(z.number()),
})
export type MetricRow = z.infer<typeof metricSchema>

type Num = string | number | undefined
type Point = { attributes?: KeyValue[]; startTimeUnixNano?: Num; timeUnixNano?: Num; flags?: number }
type NumberPoint = Point & { asDouble?: Num | null; asInt?: Num | null }
type HistogramPoint = Point & {
  count?: Num
  sum?: Num
  min?: Num
  max?: Num
  bucketCounts?: Num[]
  explicitBounds?: Num[]
}
type ExpHistogramPoint = Omit<HistogramPoint, 'bucketCounts' | 'explicitBounds'> & {
  scale?: number
  zeroCount?: Num
  positive?: { offset?: number; bucketCounts?: Num[] }
}
type SummaryPoint = Point & { count?: Num; sum?: Num; quantileValues?: { quantile?: Num; value?: Num }[] }
type Temporality = number | string | undefined
type OtlpMetric = {
  name?: string
  description?: string
  unit?: string
  gauge?: { dataPoints?: NumberPoint[] }
  sum?: { dataPoints?: NumberPoint[]; aggregationTemporality?: Temporality; isMonotonic?: boolean }
  histogram?: { dataPoints?: HistogramPoint[]; aggregationTemporality?: Temporality }
  exponentialHistogram?: { dataPoints?: ExpHistogramPoint[]; aggregationTemporality?: Temporality }
  summary?: { dataPoints?: SummaryPoint[] }
}
export type ExportMetricsRequest = {
  resourceMetrics?: { resource?: { attributes?: KeyValue[] }; scopeMetrics?: { metrics?: OtlpMetric[] }[] }[]
}

// OTLP/JSON may send any number as text, and has no other way to send NaN or Infinity.
const n = (v: Num) => (v === undefined || v === '' ? 0 : Number(v))
const orNull = (v: Num) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null)
/** Points with a value. A sender that lost sight of a series says so with a flag on an empty point, which is not a 0. */
const valued = <P extends Point>(points: P[] | undefined) => (points ?? []).filter((p) => !((p.flags ?? 0) & 1))
const temporalityOf = (t: Temporality): MetricRow['temporality'] => {
  if (t === 1 || (typeof t === 'string' && t.endsWith('DELTA'))) return 'delta'
  if (t === 2 || (typeof t === 'string' && t.endsWith('CUMULATIVE'))) return 'cumulative'
  return 'unspecified'
}

// Resource attributes that tell instances apart. Others (sdk version, language...) do not split series.
// The Kubernetes objects are here too: the cluster receiver reports every node, deployment and namespace as
// its own resource, at the same moment, and without them those series would collapse into one.
const IDENTITY = [
  'service.instance.id', 'host.name', 'host.id', 'process.pid', 'container.id', 'container.name',
  'k8s.cluster.name', 'k8s.node.name', 'k8s.node.uid', 'k8s.namespace.name', 'k8s.pod.name', 'k8s.pod.uid', 'k8s.container.name',
  'k8s.deployment.name', 'k8s.replicaset.name', 'k8s.statefulset.name', 'k8s.daemonset.name', 'k8s.job.name', 'k8s.cronjob.name',
  'k8s.hpa.name', 'k8s.resourcequota.name',
]

/** A series is one metric from one instance with one set of attributes, whatever order they arrive in. */
export function seriesId(metric: string, service: string, attributes: Record<string, string>, resource: Record<string, string>) {
  const sorted = (o: Record<string, string>) => Object.keys(o).sort().map((k) => [k, o[k]])
  const instance = IDENTITY.filter((k) => resource[k]).map((k) => [k, resource[k]])
  return createHash('sha256').update(JSON.stringify([metric, service, sorted(attributes), instance])).digest('hex').slice(0, 16)
}

/** Exponential buckets as explicit upper bounds: bucket i covers (base^(offset+i), base^(offset+i+1)]. */
export function expToExplicit(scale: number, offset: number, counts: number[], zeroCount: number) {
  const base = 2 ** (2 ** -scale)
  const bounds = [0, ...counts.map((_, i) => base ** (offset + i + 1))]
  // The first bucket holds the zeros; the last bound is dropped, as explicit histograms have one bucket more.
  return { bounds: bounds.slice(0, -1), bucket_counts: [zeroCount, ...counts] }
}

/** Every data point becomes a row. */
export function toMetricRows(projectId: string, request: ExportMetricsRequest): MetricRow[] {
  const rows: MetricRow[] = []
  for (const rm of request.resourceMetrics ?? []) {
    const resource = flatten(rm.resource?.attributes)
    const service = resource['service.name'] || 'unknown_service'
    for (const sm of rm.scopeMetrics ?? []) {
      for (const m of sm.metrics ?? []) {
        const base = {
          project_id: projectId,
          metric: (m.name ?? '').slice(0, 256),
          unit: (m.unit ?? '').slice(0, 64),
          description: (m.description ?? '').slice(0, 1024),
          service: service.slice(0, 256),
          resource,
          value: 0,
          count: 0,
          sum: 0,
          min: null,
          max: null,
          bounds: [] as number[],
          bucket_counts: [] as number[],
          quantiles: [] as number[],
          quantile_values: [] as number[],
        }
        const point = (p: Point) => {
          const attributes = flatten(p.attributes)
          const time = nanosOf(p.timeUnixNano) || BigInt(Date.now()) * 1_000_000n
          return {
            attributes,
            series: seriesId(base.metric, base.service, attributes, resource),
            timestamp: nanoTime(time),
            start_timestamp: nanoTime(nanosOf(p.startTimeUnixNano) || time),
          }
        }
        if (m.gauge || m.sum) {
          const data = (m.gauge ?? m.sum)!
          for (const p of valued(data.dataPoints)) {
            rows.push({
              ...base,
              ...point(p),
              type: m.gauge ? 'gauge' : 'sum',
              temporality: m.sum ? temporalityOf(m.sum.aggregationTemporality) : 'unspecified',
              is_monotonic: !!m.sum?.isMonotonic,
              // JSON has no NaN: older JavaScript SDKs write null for it, and that is no 0. The schema refuses it.
              value: n(p.asDouble ?? p.asInt ?? NaN),
            })
          }
        } else if (m.histogram) {
          for (const p of valued(m.histogram.dataPoints)) {
            rows.push({
              ...base,
              ...point(p),
              type: 'histogram',
              temporality: temporalityOf(m.histogram.aggregationTemporality),
              is_monotonic: true,
              count: n(p.count),
              sum: n(p.sum),
              min: orNull(p.min),
              max: orNull(p.max),
              bounds: (p.explicitBounds ?? []).map(n),
              bucket_counts: (p.bucketCounts ?? []).map(n),
            })
          }
        } else if (m.exponentialHistogram) {
          for (const p of valued(m.exponentialHistogram.dataPoints)) {
            const converted = expToExplicit(p.scale ?? 0, p.positive?.offset ?? 0, (p.positive?.bucketCounts ?? []).map(n), n(p.zeroCount))
            rows.push({
              ...base,
              ...point(p),
              type: 'histogram',
              temporality: temporalityOf(m.exponentialHistogram.aggregationTemporality),
              is_monotonic: true,
              count: n(p.count),
              sum: n(p.sum),
              min: orNull(p.min),
              max: orNull(p.max),
              ...converted,
            })
          }
        } else if (m.summary) {
          for (const p of valued(m.summary.dataPoints)) {
            // A quantile of nothing is NaN: left out, while the count and the sum still stand.
            const qv = (p.quantileValues ?? []).filter((q) => Number.isFinite(n(q.value)))
            rows.push({
              ...base,
              ...point(p),
              type: 'summary',
              temporality: 'cumulative',
              is_monotonic: true,
              count: n(p.count),
              sum: n(p.sum),
              quantiles: qv.map((q) => n(q.quantile)),
              quantile_values: qv.map((q) => n(q.value)),
            })
          }
        }
      }
    }
  }
  return rows
}

/** The q-quantile of a histogram, interpolating linearly inside the bucket it falls in (as Prometheus does). */
export function histogramQuantile(q: number, bounds: number[], counts: number[]): number | null {
  const total = counts.reduce((a, b) => a + b, 0)
  if (total <= 0) return null
  const rank = q * total
  let seen = 0
  for (let i = 0; i < counts.length; i++) {
    const c = counts[i]!
    if (seen + c >= rank && c > 0) {
      const lower = i === 0 ? Math.min(0, bounds[0] ?? 0) : bounds[i - 1]!
      // The overflow bucket has no upper bound: report its lower bound.
      if (i >= bounds.length) return lower
      const upper = bounds[i]!
      return lower + (upper - lower) * ((rank - seen) / c)
    }
    seen += c
  }
  return bounds.at(-1) ?? null
}

/** Whole numbers as they are, others to three significant figures. */
export const significant = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(3))))

/** A value in its OpenTelemetry unit, the way a person reads it in a notification: 246ms, 200 MB, 12%. */
export function withUnit(v: number, unit: string) {
  if (unit === 's') return Math.abs(v) < 1 ? `${significant(v * 1000)}ms` : `${significant(v)}s`
  if (unit === 'ms') return `${significant(v)}ms`
  if (unit.endsWith('/s')) return `${significant(v)}/s`
  // Near the whole it is the last digits that tell: 99.85% is not 99.9%.
  if (unit === '1') return `${Number((v * 100).toPrecision(v > 0.9 && v < 1 ? 4 : 3))}%`
  if (unit === 'By') {
    const i = Math.max(0, Math.min(4, Math.floor(Math.log2(Math.max(1, Math.abs(v))) / 10)))
    return `${significant(v / 1024 ** i)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`
  }
  return unit && !unit.startsWith('{') ? `${significant(v)} ${unit}` : significant(v)
}
