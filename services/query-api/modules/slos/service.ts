// Service level objectives: how much of the error budget is left, and how fast it is burning.
import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { SloRepository } from './repository.ts'
import { UptimeRepository } from '../uptime/repository.ts'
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

@Service(SloRepository, UptimeRepository)
export class SloService extends BaseService<SloRepository> {
  private readonly uptime: UptimeRepository

  constructor(repo: SloRepository, uptime: UptimeRepository) {
    super(repo)
    this.uptime = uptime
  }

  async list(project: string) {
    const slos = await this.repo.list(project)
    const checks = slos.some((s) => s.kind === 'uptime') ? await this.uptime.list(project) : []
    const views = await Promise.all(slos.map((s) => this.measure(project, s, checks)))
    return views.map(({ budget: _, ...v }) => v).sort((a, b) => (a.remaining ?? 2) - (b.remaining ?? 2))
  }

  /** The SLOs as saved, without measuring them. */
  specs(project: string) {
    return this.repo.list(project)
  }

  async get(project: string, id: string) {
    const slo = await this.find(project, id)
    return this.measure(project, slo, slo.kind === 'uptime' ? await this.uptime.list(project) : [])
  }

  /** A new SLO; `id` only when one comes back from the history under the id it had. */
  async create(project: string, spec: SloSpec, id: string = crypto.randomUUID()) {
    await this.checkExists(project, spec)
    await this.repo.save(project, id, spec)
    return { id, ...spec }
  }

  async update(project: string, id: string, spec: SloSpec) {
    await this.find(project, id)
    await this.checkExists(project, spec)
    await this.repo.save(project, id, spec)
    return { id, ...spec }
  }

  async remove(project: string, id: string) {
    const { id: _, ...spec } = await this.find(project, id)
    await this.repo.save(project, id, spec, true)
  }

  private async checkExists(project: string, spec: SloSpec) {
    if (spec.kind === 'uptime' && !(await this.uptime.list(project)).some((c) => c.id === spec.check_id)) throw fail(400, 'no such uptime check')
  }

  private async measure(project: string, s: Slo, checks: Awaited<ReturnType<UptimeRepository['list']>>) {
    const now = Date.now()
    const step = s.window_days <= 2 ? 600 : s.window_days <= 7 ? 3600 : 6 * 3600
    const c = s.kind === 'uptime' ? checks.find((x) => x.id === s.check_id) : undefined
    const multi = (c?.locations ?? ['server']).length > 1
    const [window, recent] = await Promise.all([
      this.repo.buckets(project, s, now - s.window_days * DAY, now, step, multi),
      this.repo.buckets(project, s, now - 6 * HOUR, now, 300, multi),
    ])
    // An uptime SLO names its check (null once the check is deleted); each probe stands for its interval of time.
    const check = s.kind === 'uptime' ? (c ? { id: c.id, name: c.name, url: c.url, interval_seconds: c.interval_seconds } : null) : undefined
    return { ...s, ...summarise(s, window, recent, now), interval_seconds: step, ...(check !== undefined ? { check } : {}) }
  }

  private async find(project: string, id: string) {
    const slo = await this.repo.find(project, id)
    if (!slo) throw fail(404, 'no such SLO')
    return slo
  }
}
