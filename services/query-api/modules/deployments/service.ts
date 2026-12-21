import { BaseService } from '../../lib/core.ts'
import type { Window } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { DeploymentRepository, type Reported } from './repository.ts'
import { SETTLE_MS, verdict } from './verdict.ts'

/** A version first seen this close to the window's start was most likely running before it: not a deploy. */
const RUNNING_BEFORE_MS = 10 * 60_000
const MAX_JUDGED = 60

@Service(DeploymentRepository)
export class DeploymentService extends BaseService<DeploymentRepository> {
  /** Deploys in the window, newest first: found from spans, or reported by CI, each judged against before. */
  async list(project: string, w: Window, service?: string) {
    const [seen, reported] = await Promise.all([this.repo.seen(project, w), this.repo.reported(project, w)])
    const key = (s: string, v: string) => `${s}\u0000${v}`
    const byKey = new Map<string, { service: string; version: string; at: number; source: 'detected' | 'reported'; last?: string } & Partial<Omit<Reported, 'at' | 'service' | 'version'>>>()
    for (const s of seen) {
      const at = Date.parse(s.first)
      if (at - w.from < RUNNING_BEFORE_MS) continue
      byKey.set(key(s.service, s.version), { service: s.service, version: s.version, at, source: 'detected', last: s.last })
    }
    // A report wins: its time is when CI deployed, and it brings the commit, link and environment.
    for (const r of reported) byKey.set(key(r.service, r.version), { ...byKey.get(key(r.service, r.version)), ...r, at: Date.parse(r.at), source: 'reported' })
    const all = [...byKey.values()].filter((d) => !service || d.service === service).sort((a, b) => b.at - a.at)
    const now = Date.now()
    return Promise.all(
      all.map(async (d, i) => {
        // The newest are judged; older ones in a long list are listed without, to keep the page quick.
        if (i >= MAX_JUDGED) return { ...d, at: new Date(d.at).toISOString(), before: null, after: null, verdict: null }
        // Rollups are per minute: the deploy's own minute counts as after, so before holds only the old version.
        const m = Math.floor(d.at / 60_000) * 60_000
        const [before, after] = await Promise.all([this.repo.window(project, d.service, m - SETTLE_MS, m), this.repo.window(project, d.service, m, Math.min(now, m + SETTLE_MS))])
        return { ...d, at: new Date(d.at).toISOString(), before, after, verdict: verdict(before, after, now - d.at) }
      }),
    )
  }

  async report(project: string, d: Omit<Reported, 'at'> & { at?: string }) {
    const at = d.at ? Date.parse(d.at) : Date.now()
    await this.repo.report(project, { ...d, at })
    return { ...d, at: new Date(at).toISOString() }
  }
}
