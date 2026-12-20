// Service level objectives: how much of the error budget is left, and how fast it is burning.
import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { SloRepository } from './repository.ts'
import type { Bucket, Slo, SloSpec } from './schema.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/**
 * Burn rate: how many times faster than sustainable the budget is being spent (1 spends it exactly
 * over the window). Burning 14.4 times over the last hour, and 6 over six, is the multiwindow page
 * threshold from Google's SRE workbook for a 30-day objective.
 */
const FAST = { short: 14.4, long: 6 }

/** Budget left, burn rates and status from the window's buckets and the last six hours'. */
export function summarise(spec: SloSpec, window: Bucket[], recent: Bucket[], now: number) {
  const allowed = 1 - spec.objective
  const sum = (bs: Bucket[]) => bs.reduce((a, b) => ({ total: a.total + b.total, good: a.good + b.good }), { total: 0, good: 0 })
  const burn = (bs: Bucket[]) => {
    const { total, good } = sum(bs)
    return total ? (total - good) / total / allowed : null
  }
  const { total, good } = sum(window)
  const sli = total ? good / total : null
  const remaining = total ? 1 - (total - good) / (total * allowed) : null
  const burn_1h = burn(recent.filter((b) => b.t >= now - HOUR))
  const burn_6h = burn(recent)
  const status =
    remaining === null ? 'no data' : remaining <= 0 ? 'breached' : burn_1h !== null && burn_6h !== null && burn_1h >= FAST.short && burn_6h >= FAST.long ? 'burning fast' : remaining < 0.25 ? 'at risk' : 'healthy'
  // Budget left over the window as it went, bucket by bucket from its start.
  let seenTotal = 0
  let seenBad = 0
  const budget = window.map((b) => {
    seenTotal += b.total
    seenBad += b.total - b.good
    return [b.t, seenTotal ? 1 - seenBad / (seenTotal * allowed) : 1] as [number, number]
  })
  return { sli, total, bad: total - good, remaining, burn_1h, burn_6h, status, budget }
}

@Service(SloRepository)
export class SloService extends BaseService<SloRepository> {
  async list(project: string) {
    const slos = await this.repo.list(project)
    const views = await Promise.all(slos.map((s) => this.measure(project, s)))
    return views.map(({ budget: _, ...v }) => v).sort((a, b) => (a.remaining ?? 2) - (b.remaining ?? 2))
  }

  async get(project: string, id: string) {
    return this.measure(project, await this.find(project, id))
  }

  async create(project: string, spec: SloSpec) {
    const id = crypto.randomUUID()
    await this.repo.save(project, id, spec)
    return { id, ...spec }
  }

  async update(project: string, id: string, spec: SloSpec) {
    await this.find(project, id)
    await this.repo.save(project, id, spec)
    return { id, ...spec }
  }

  async remove(project: string, id: string) {
    const { id: _, ...spec } = await this.find(project, id)
    await this.repo.save(project, id, spec, true)
  }

  private async measure(project: string, s: Slo) {
    const now = Date.now()
    const step = s.window_days <= 2 ? 600 : s.window_days <= 7 ? 3600 : 6 * 3600
    const [window, recent] = await Promise.all([
      this.repo.buckets(project, s, now - s.window_days * DAY, now, step),
      this.repo.buckets(project, s, now - 6 * HOUR, now, 300),
    ])
    return { ...s, ...summarise(s, window, recent, now), interval_seconds: step }
  }

  private async find(project: string, id: string) {
    const slo = await this.repo.find(project, id)
    if (!slo) throw fail(404, 'no such SLO')
    return slo
  }
}
