import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { UptimeRepository } from '../uptime/repository.ts'
import { type Day, overallOf, renderPage, type Summary } from './render.ts'
import { StatusRepository } from './repository.ts'
import type { PageSpec } from './schema.ts'

const DAYS = 90
/** Public pages are computed at most this often, however often they are loaded. */
const FRESH_MS = 30_000

@Service(StatusRepository, UptimeRepository)
export class StatusService extends BaseService<StatusRepository> {
  private readonly uptime: UptimeRepository
  private readonly cache = new Map<string, { at: number; summary: Summary | null }>()

  constructor(repo: StatusRepository, uptime: UptimeRepository) {
    super(repo)
    this.uptime = uptime
  }

  // ---------- managing pages ----------

  list(project: string) {
    return this.repo.list(project)
  }

  async save(project: string, id: string | null, spec: PageSpec) {
    const pages = await this.repo.list(project)
    if (id && !pages.some((p) => p.id === id)) throw fail(404, 'no such status page')
    if (!id && pages.length >= 20) throw fail(400, 'at most 20 status pages per project')
    const taken = await this.repo.bySlug(spec.slug)
    if (taken && taken.id !== id) throw fail(409, `/status/${spec.slug} is already in use; choose another address`)
    const checks = new Set((await this.uptime.list(project)).map((c) => c.id))
    const missing = spec.components.filter((c) => !checks.has(c.check_id))
    if (missing.length) throw fail(400, 'every component must be one of this project’s uptime checks')
    const key = id ?? crypto.randomUUID()
    await this.repo.save(project, key, spec)
    this.cache.clear()
    return { id: key, project, ...spec }
  }

  async remove(project: string, id: string) {
    const page = (await this.repo.list(project)).find((p) => p.id === id)
    if (!page) throw fail(404, 'no such status page')
    await this.repo.save(project, id, page, true)
    this.cache.clear()
  }

  // ---------- the public page ----------

  /** What the public sees at /status/<slug>, or null when there is no such page. */
  async summary(slug: string): Promise<Summary | null> {
    const hit = this.cache.get(slug)
    if (hit && Date.now() - hit.at < FRESH_MS) return hit.summary
    const summary = await this.compute(slug)
    this.cache.set(slug, { at: Date.now(), summary })
    // Unknown slugs are cached too, so guessing addresses costs no queries; the map stays small.
    if (this.cache.size > 1000) this.cache.delete(this.cache.keys().next().value!)
    return summary
  }

  private async compute(slug: string): Promise<Summary | null> {
    const page = await this.repo.bySlug(slug)
    if (!page) return null
    const checks = await this.uptime.list(page.project)
    const ids = page.components.map((c) => c.check_id)
    const [states, daily] = await Promise.all([this.uptime.states(ids.map((id) => ({ project: page.project, id }))), this.repo.daily(page.project, ids, DAYS)])
    const components = page.components
      .map((c, i) => {
        const check = checks.find((k) => k.id === c.check_id)
        if (!check) return null
        const days: Day[] = daily.filter((d) => d.check_id === c.check_id).map((d) => ({ day: d.day, n: Number(d.n), failed: Number(d.failed) }))
        const n = days.reduce((a, d) => a + d.n, 0)
        const failed = days.reduce((a, d) => a + d.failed, 0)
        const status = !check.enabled ? 'unknown' : (states[i]?.status ?? 'unknown')
        return { name: c.name, status, uptime: n ? (n - failed) / n : null, days }
      })
      .filter((c) => c !== null)
    return { title: page.title, description: page.description, overall: overallOf(components), components, updated_at: new Date().toISOString() }
  }

  /** The days a page shows, oldest first, as ClickHouse names them (UTC dates). */
  days() {
    const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate())
    return Array.from({ length: DAYS }, (_, i) => new Date(today - (DAYS - 1 - i) * 86_400_000).toISOString().slice(0, 10))
  }

  render(summary: Summary) {
    return renderPage(summary, this.days())
  }
}
