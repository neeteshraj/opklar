// Exceptions grouped by cause: what is failing, since when, how often, for how many people, and where.
import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { fail, type Window } from '../../lib/http.ts'
import { ExceptionRepository } from './repository.ts'
import type { Decision, ListQuery } from './schema.ts'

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
}
