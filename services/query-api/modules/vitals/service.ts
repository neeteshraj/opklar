import { BaseService } from '../../lib/core.ts'
import type { Step, Window } from '../../lib/http.ts'
import { stepsOf } from '../../lib/series.ts'
import type { VitalsQuery } from '../dashboards/schema.ts'
import { Service } from '../../../shared/di.ts'
import { VitalsRepository } from './repository.ts'

/** Google's thresholds: good up to the first, poor from the second. */
export const THRESHOLDS: Record<string, [number, number]> = { LCP: [2500, 4000], INP: [200, 500], CLS: [0.1, 0.25], FCP: [1800, 3000], TTFB: [800, 1800] }
export const METRICS = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] as const
export const ratingOf = (metric: string, v: number | null) => (v === null || !THRESHOLDS[metric] ? null : v <= THRESHOLDS[metric][0] ? 'good' : v <= THRESHOLDS[metric][1] ? 'needs-improvement' : 'poor')

const num = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v))

const MAX_SERIES = 20

@Service(VitalsRepository)
export class VitalsService extends BaseService<VitalsRepository> {
  /** A panel or alert rule's series, in the shape every source answers with. */
  async series(project: string, q: VitalsQuery, w: Window, step?: Step) {
    const { step: s, origin } = stepsOf(w, step)
    const rows = await this.repo.seriesOf(project, q, w, s, origin)
    const series = new Map<string, { labels: Record<string, string>; points: [number, number | null][]; total: number }>()
    for (const r of rows) {
      const one = series.get(r.label) ?? { labels: q.group_by ? { [q.group_by]: r.label } : {}, points: [], total: 0 }
      one.points.push([Number(r.bucket), num(r.v)])
      one.total += Number(r.n)
      series.set(r.label, one)
    }
    const sorted = [...series.values()].sort((a, b) => b.total - a.total)
    return {
      source: 'vitals',
      // How much a page jumps about is a score, neither a time nor a share.
      unit: q.stat === 'poor_share' ? '1' : q.metric === 'CLS' ? '' : 'ms',
      agg: q.stat,
      interval_seconds: s,
      truncated: sorted.length > MAX_SERIES,
      series: sorted.slice(0, MAX_SERIES).map(({ labels, points }) => ({ labels, points })),
    }
  }

  async overview(project: string, w: Window, device: string, host: string) {
    const f = { project, w, device, host }
    const span = w.to - w.from
    const before = { ...f, w: { from: w.from - span, to: w.from } }
    const step = Math.max(300, Math.round(span / 1000 / 60))
    const [now, prev, pages, series, hosts] = await Promise.all([this.repo.totals(f), this.repo.totals(before), this.repo.pages(f), this.repo.series(f, step), this.repo.hosts(project, w)])
    const metrics = METRICS.map((m) => {
      const r = now.find((x) => x.metric === m)
      const p = prev.find((x) => x.metric === m)
      const p75 = num(r?.p75)
      return { metric: m, p75, rating: ratingOf(m, p75), n: Number(r?.n ?? 0), good: num(r?.good), poor: num(r?.poor), previous: num(p?.p75), thresholds: THRESHOLDS[m] }
    })
    // One row per page, its metrics side by side; a page's visits are counted by its first paint.
    const byPage = new Map<string, Record<string, { p75: number | null; n: number; poor: number | null; rating: string | null }>>()
    for (const r of pages) {
      const row = byPage.get(r.page) ?? {}
      const p75 = num(r.p75)
      row[r.metric] = { p75, n: Number(r.n), poor: num(r.poor), rating: ratingOf(r.metric, p75) }
      byPage.set(r.page, row)
    }
    return {
      metrics,
      pages: [...byPage].map(([page, m]) => ({ page, views: Math.max(m.FCP?.n ?? 0, m.TTFB?.n ?? 0, m.LCP?.n ?? 0), metrics: m })).sort((a, b) => b.views - a.views).slice(0, 200),
      series: series.map((s) => ({ t: Number(s.t), metric: s.metric, p75: num(s.p75), n: Number(s.n) })),
      step,
      hosts: hosts.map((h) => h.host).filter(Boolean),
    }
  }
}
