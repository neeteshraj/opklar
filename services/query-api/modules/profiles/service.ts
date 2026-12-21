import { BaseService } from '../../lib/core.ts'
import type { Window } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import type { ProfilesQuery } from '../dashboards/schema.ts'

const STEPS = [60, 300, 900, 3600, 3 * 3600, 6 * 3600, 86_400]
import { diffFlame, flame } from './flame.ts'
import { ProfileRepository } from './repository.ts'

@Service(ProfileRepository)
export class ProfileService extends BaseService<ProfileRepository> {
  /** Each service that sent profiles in the window, with its profile types. */
  async types(project: string, w: Window) {
    const rows = await this.repo.types(project, w)
    const by = new Map<string, { service: string; types: { type: string; unit: string; total: number }[] }>()
    for (const r of rows) {
      if (!by.has(r.service)) by.set(r.service, { service: r.service, types: [] })
      by.get(r.service)!.types.push({ type: r.type, unit: r.unit, total: Number(r.total) })
    }
    return [...by.values()]
  }

  async flame(project: string, w: Window, service: string, type: string, spans: string[]) {
    const rows = await this.repo.stacks(project, w, service, type, spans)
    // ponytail: the 20,000 heaviest stacks; the rest are left out of the graph, not added to any frame.
    return { unit: rows[0]?.unit ?? '', truncated: rows.length === 20000, root: flame(rows.map((r) => ({ stack: r.stack, value: Number(r.value) }))) }
  }

  /** The target window against a baseline, frame by frame. */
  async diff(project: string, base: Window, target: Window, service: string, type: string) {
    const [b, t] = await Promise.all([this.repo.stacks(project, base, service, type, []), this.repo.stacks(project, target, service, type, [])])
    const of = (rows: typeof b) => rows.map((r) => ({ stack: r.stack, value: Number(r.value) }))
    return { unit: t[0]?.unit ?? b[0]?.unit ?? '', truncated: b.length === 20000 || t.length === 20000, root: diffFlame(of(b), of(t)) }
  }

  /** A panel or alert query: one series over time, in the same shape as every source's. */
  async series(project: string, q: ProfilesQuery, w: Window, step?: number) {
    const s = step ?? STEPS.find((x) => (w.to - w.from) / 1000 / x <= 150) ?? 86_400
    const rows = await this.repo.series(project, q, w, s)
    const raw = rows.find((r) => r.unit)?.unit ?? ''
    const share = !!q.function && q.measure !== 'value'
    return {
      source: 'profiles',
      // Shares are fractions; CPU time is converted to ms; bytes as bytes; anything else counted.
      unit: share ? '1' : raw === 'nanoseconds' ? 'ms' : raw === 'bytes' ? 'By' : raw,
      agg: q.measure,
      interval_seconds: s,
      truncated: false,
      series: rows.length ? [{ labels: {}, points: rows.map((r) => [Number(r.bucket), Number(r.v)] as [number, number | null]) }] : [],
    }
  }

  byTrace(project: string, trace: string) {
    return this.repo.byTrace(project, trace)
  }
}
