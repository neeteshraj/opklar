// Exceptions grouped by cause: what is failing, since when, how often, for how many people, and where.
import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { fail, type Window } from '../../lib/http.ts'
import { ExceptionRepository } from './repository.ts'
import type { Decision, ExceptionFilters, ListQuery, SeriesQuery } from './schema.ts'

const SERIES_STEPS = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21_600, 43_200, 86_400]
const MAX_SERIES = 30

/** Buckets for the trend lines: about 48 per window, at least a minute each. */
const stepFor = (w: Window) => Math.max(60, Math.ceil((w.to - w.from) / 1000 / 48 / 60) * 60)
/** Every bucket from the window's start, with zero where there were no occurrences. */
const fill = (w: Window, step: number, counts: Map<number, number>) => {
  const start = Math.floor(w.from / 1000 / step) * step
  return Array.from({ length: Math.ceil((w.to / 1000 - start) / step) }, (_, i) => [start + i * step, counts.get(start + i * step) ?? 0] as const)
}

@Service(ExceptionRepository)
export class ExceptionService extends BaseService<ExceptionRepository> {
  async list(project: string, w: Window, f: ListQuery) {
    const step = stepFor(w)
    const groups = await this.repo.groups(project, w, f)
    if (!groups.length) return { interval_seconds: step, groups: [] }
    const fps = groups.map((g) => g.fingerprint)
    const [firsts, buckets] = await Promise.all([this.repo.firstSeen(project, fps), this.repo.trends(project, fps, w, step)])
    const first = new Map(firsts.map((r) => [r.fingerprint, r.first_seen]))
    const counts = new Map<string, Map<number, number>>()
    for (const b of buckets) counts.set(b.fingerprint, (counts.get(b.fingerprint) ?? new Map()).set(b.t, b.n))
    return {
      interval_seconds: step,
      groups: groups.map((g) => ({
        fingerprint: g.fingerprint,
        type: g.last_type,
        message: g.last_message,
        culprit: g.last_culprit,
        services: g.services,
        events: g.events,
        users: g.users,
        // "New" means new: first seen across all retention, not just this window.
        first_seen: first.get(g.fingerprint) ?? g.last_seen,
        last_seen: g.last_seen,
        status: g.state,
        // Of the traces it appears in, the share where it was thrown rather than passed up. null: never in a trace.
        origin_share: g.traced ? g.started / g.traced : null,
        trend: fill(w, step, counts.get(g.fingerprint) ?? new Map()).map(([, n]) => n),
      })),
    }
  }

  async get(project: string, fp: string, w: Window) {
    const step = stepFor(w)
    const d = await this.repo.detail(project, fp, w, step)
    if (!d.latest) throw fail(404, 'no such exception group')
    const status = !d.status
      ? 'unresolved'
      : d.status.status === 'resolved' && Date.parse(d.latest.at) > Date.parse(d.status.updated_at)
        ? 'regressed'
        : d.status.status
    const dimensions: Record<string, { value: string; n: number }[]> = {}
    for (const { key, value, n } of d.breakdown) {
      dimensions[key] ??= []
      dimensions[key].push({ value, n })
    }
    return {
      fingerprint: fp,
      ...d.latest,
      ...d.summary,
      status,
      status_changed_at: d.status?.updated_at ?? null,
      interval_seconds: step,
      series: fill(w, step, new Map(d.series.map((s) => [s.t, s.n]))),
      dimensions,
      messages: d.messages,
      recent: d.recent,
      // Itself included: how often this group comes first in its own traces.
      related: d.related,
    }
  }

  async setStatus(project: string, fp: string, status: Decision) {
    if (!(await this.repo.exists(project, fp))) throw fail(404, 'no such exception group')
    const now = Date.now()
    await this.repo.setStatus(project, fp, status, now)
    return { fingerprint: fp, status, updated_at: new Date(now).toISOString() }
  }

  /** Exceptions over time, for panels and alerts, in the shape metric queries answer with. */
  async series(project: string, q: SeriesQuery, w: Window) {
    const step = q.step ?? SERIES_STEPS.find((s) => (w.to - w.from) / 1000 / s <= 150) ?? 86_400
    const rows = await this.repo.series(project, w, q, step)
    const series = new Map<string, { labels: Record<string, string>; points: [number, number | null][]; total: number }>()
    for (const r of rows) {
      const s = series.get(r.key) ?? { labels: q.group_by ? { [q.group_by]: r.label } : {}, points: [], total: 0 }
      s.points.push([r.bucket, q.measure === 'rate' ? r.n / step : r.n])
      s.total += r.n
      series.set(r.key, s)
    }
    const sorted = [...series.values()].sort((a, b) => b.total - a.total)
    return {
      source: 'exceptions',
      unit: q.measure === 'rate' ? '{exception}/s' : '{exception}',
      agg: q.measure,
      interval_seconds: step,
      truncated: sorted.length > MAX_SERIES,
      series: sorted.slice(0, MAX_SERIES).map(({ labels, points }) => ({ labels, points })),
    }
  }

  /** Groups never seen before the window: what a "new exception" alert reports. */
  newGroups(project: string, w: Window, f: ExceptionFilters) {
    return this.repo.newGroups(project, w, f)
  }

  /** Resolved groups that happened again in the window. */
  regressions(project: string, w: Window, f: ExceptionFilters) {
    return this.repo.regressions(project, w, f)
  }
}
