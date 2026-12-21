import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { UptimeRepository } from '../uptime/repository.ts'
import { multiOf } from '../uptime/service.ts'
import { componentStatus, latestStatus, overallOf, sortNotices } from './notices.ts'
import { type Day, type PublicNotice, renderPage, type Summary } from './render.ts'
import { StatusRepository } from './repository.ts'
import type { Notice, noticeSchema, PageSpec, updateSchema } from './schema.ts'
import type { z } from 'zod'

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
    const now = Date.now()
    const ids = page.components.map((c) => c.check_id)
    const [checks, states, daily, notices] = await Promise.all([
      this.uptime.list(page.project),
      this.uptime.states(ids.map((id) => ({ project: page.project, id }))),
      this.uptime.list(page.project).then((all) => this.repo.daily(page.project, ids, DAYS, multiOf(all))),
      this.repo.notices(page.project, page.id),
    ])
    const components = page.components
      .map((c, i) => {
        const check = checks.find((k) => k.id === c.check_id)
        if (!check) return null
        const days: Day[] = daily.filter((d) => d.check_id === c.check_id).map((d) => ({ day: d.day, n: Number(d.n), failed: Number(d.failed) }))
        const n = days.reduce((a, d) => a + d.n, 0)
        const failed = days.reduce((a, d) => a + d.failed, 0)
        const checkStatus = !check.enabled ? 'unknown' : (states[i]?.status ?? 'unknown')
        return { name: c.name, status: componentStatus(checkStatus, c.check_id, notices, now), uptime: n ? (n - failed) / n : null, days }
      })
      .filter((c) => c !== null)
    // Notices name checks; the public sees the names the page gives them.
    const names = new Map(page.components.map((c) => [c.check_id, c.name]))
    const show = (n: Notice): PublicNotice => ({
      kind: n.kind,
      title: n.title,
      impact: n.impact,
      status: n.kind === 'incident' ? latestStatus(n) : now < Date.parse(n.starts_at!) ? 'scheduled' : now < Date.parse(n.ends_at!) ? 'in progress' : 'completed',
      components: n.components.map((id) => names.get(id)).filter((x): x is string => !!x),
      starts_at: n.starts_at,
      ends_at: n.ends_at,
      updates: n.updates,
    })
    const sorted = sortNotices(notices, now)
    return {
      title: page.title,
      description: page.description,
      overall: overallOf(components.map((c) => c.status), notices, now),
      components,
      incidents: sorted.incidents.map(show),
      maintenance: sorted.maintenance.map(show),
      past: sorted.past.map(show),
      updated_at: new Date(now).toISOString(),
    }
  }

  // ---------- incidents and maintenance ----------

  async notices(project: string, pageId: string) {
    await this.page(project, pageId)
    return this.repo.notices(project, pageId)
  }

  async createNotice(project: string, pageId: string, input: z.infer<typeof noticeSchema>) {
    const page = await this.page(project, pageId)
    const known = new Set(page.components.map((c) => c.check_id))
    if (input.components.some((c) => !known.has(c))) throw fail(400, 'notices can only name this page’s components')
    const now = new Date().toISOString()
    const n: Notice = {
      id: crypto.randomUUID(),
      page_id: pageId,
      kind: input.kind,
      title: input.title,
      components: input.components,
      created_at: now,
      ...(input.kind === 'incident'
        ? { impact: input.impact, updates: [{ at: now, status: input.status, message: input.message }] }
        : { starts_at: new Date(input.starts_at).toISOString(), ends_at: new Date(input.ends_at).toISOString(), updates: [{ at: now, message: input.message }] }),
    }
    await this.repo.saveNotice(project, n)
    this.cache.clear()
    return n
  }

  async addUpdate(project: string, pageId: string, id: string, input: z.infer<typeof updateSchema>) {
    const n = await this.notice(project, pageId, id)
    if (n.kind === 'incident' && !input.status) throw fail(400, 'an incident update needs a status')
    if (n.kind === 'incident' && latestStatus(n) === 'resolved' && input.status !== 'resolved') throw fail(400, 'this incident is resolved; open a new one')
    const updated: Notice = { ...n, updates: [...n.updates, { at: new Date().toISOString(), ...(n.kind === 'incident' ? { status: input.status } : {}), message: input.message }].slice(-100) }
    await this.repo.saveNotice(project, updated)
    this.cache.clear()
    return updated
  }

  async removeNotice(project: string, pageId: string, id: string) {
    await this.repo.saveNotice(project, await this.notice(project, pageId, id), true)
    this.cache.clear()
  }

  private async page(project: string, id: string) {
    const page = (await this.repo.list(project)).find((p) => p.id === id)
    if (!page) throw fail(404, 'no such status page')
    return page
  }

  private async notice(project: string, pageId: string, id: string) {
    const n = (await this.repo.notices(project, pageId)).find((x) => x.id === id)
    if (!n) throw fail(404, 'no such incident or maintenance')
    return n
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
