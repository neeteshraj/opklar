import { histogramQuantile } from '../../../shared/metric.ts'
import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { fail, type Window } from '../../lib/http.ts'
import { type Labels, MetricRepository, type PointRow } from './repository.ts'
import { AGGS, kindOf, type MetricQuery } from './schema.ts'

const STEPS = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21_600, 43_200, 86_400]
const MAX_SERIES = 30

export type MetricSeries = { labels: Labels; points: [number, number | null][] }

@Service(MetricRepository)
export class MetricService extends BaseService<MetricRepository> {
  async catalog(project: string) {
    const metrics = await this.repo.catalog(project)
    return metrics.map((m) => ({ ...m, kind: kindOf(m), aggregations: AGGS[kindOf(m)] }))
  }

  /** What can be grouped and filtered on: "service", then attribute and resource keys. */
  async attributes(project: string, metric: string, w: Window) {
    const [attrs, services] = await this.repo.attributes(project, metric, w)
    return { keys: [{ key: 'service', values: services.map((s) => s.service), source: 'service' }, ...attrs] }
  }

  /** A metric as series over time: also what alert rules evaluate. At most 30 series, largest first. */
  async query(project: string, metric: string, q: MetricQuery, w: Window) {
    const meta = await this.repo.meta(project, metric)
    // A metric that has not arrived (yet) is an empty chart, not an error: panels and runtime tabs name
    // metrics before a service reports them.
    if (!meta) return { metric, type: '', kind: 'gauge' as const, unit: '', description: '', agg: q.agg ?? '', aggregations: [] as readonly string[], interval_seconds: 60, truncated: false, series: [] as MetricSeries[] }
    const kind = kindOf(meta)
    const agg = q.agg ?? AGGS[kind][0]
    if (!(AGGS[kind] as readonly string[]).includes(agg)) throw fail(400, `agg must be one of ${AGGS[kind].join(', ')} for this ${kind}`)
    const step = q.step ?? STEPS.find((s) => (w.to - w.from) / 1000 / s <= 150) ?? 86_400

    const rows = await this.repo.points(project, metric, kind, agg, q, w, step)
    const points = kind === 'histogram' ? histogramValues(rows, agg, step) : rows

    const series = new Map<string, MetricSeries & { total: number }>()
    for (const p of points) {
      const id = JSON.stringify(p.labels)
      const s = series.get(id) ?? { labels: p.labels, points: [], total: 0 }
      const v = p.value === null || p.value === undefined || Number.isNaN(Number(p.value)) ? null : Number(p.value)
      s.points.push([p.bucket, v])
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
      truncated: sorted.length > MAX_SERIES,
      series: sorted.slice(0, MAX_SERIES).map(({ labels, points: p }): MetricSeries => ({ labels, points: p })),
    }
  }
}

/**
 * One value per bucket and group from histogram rows. Counts add up only between identical bucket layouts:
 * where series in one bucket disagree (an SDK upgrade or a changed view), quantiles come from the layout
 * holding the most observations; avg and rate still count them all.
 * ponytail: picks one layout instead of re-binning; merge layouts if mixed fleets become common.
 */
function histogramValues(rows: PointRow[], agg: string, step: number): PointRow[] {
  const merged = new Map<string, PointRow & { top: number }>()
  for (const r of rows) {
    const id = `${r.bucket}\u0000${JSON.stringify(r.labels)}`
    const seen = merged.get(id)
    if (!seen) {
      merged.set(id, { ...r, top: r.n ?? 0 })
      continue
    }
    if ((r.n ?? 0) > seen.top) Object.assign(seen, { b: r.b, counts: r.counts, top: r.n })
    seen.n = (seen.n ?? 0) + (r.n ?? 0)
    seen.s = (seen.s ?? 0) + (r.s ?? 0)
  }
  return [...merged.values()].map((r) => ({
    bucket: r.bucket,
    labels: r.labels,
    value: agg === 'avg' ? (r.n ? r.s! / r.n : null) : agg === 'rate' ? r.n! / step : histogramQuantile(Number(agg.slice(1)) / 100, r.b!, r.counts!),
  }))
}
