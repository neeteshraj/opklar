import { asOf } from '../../lib/repeat.ts'
import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { UptimeRepository } from '../uptime/repository.ts'
import { multiOf } from '../uptime/service.ts'
import { componentStatus, latestStatus, overallOf, sortNotices } from './notices.ts'
import { type Day, type PublicNotice, renderPage, type Summary } from './render.ts'
import { StatusRepository } from './repository.ts'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { log } from '../../../shared/runtime.ts'
import { Notifier } from '../alerts/notifier.ts'
import { confirmation, update } from './emails.ts'
import type { Notice, noticeSchema, Page, PageSpec, updateSchema } from './schema.ts'

const DAYS = 90
/** Public pages are computed at most this often, however often they are loaded. */
const FRESH_MS = 30_000

@Service(StatusRepository, UptimeRepository, Notifier)
export class StatusService extends BaseService<StatusRepository> {
  private readonly uptime: UptimeRepository
  private readonly mailer: Notifier
  private readonly cache = new Map<string, { at: number; summary: Summary | null }>()

  constructor(repo: StatusRepository, uptime: UptimeRepository, mailer: Notifier) {
    super(repo)
    this.uptime = uptime
    this.mailer = mailer
  }

  // ---------- subscribers ----------

  /** Subscriptions need the page to allow them, this server to send email, and its public address for links. */
  private takes(page: { subscriptions?: boolean }) {
    return !!page.subscriptions && this.mailer.email && this.mailer.link('/') !== undefined
  }

  /** Whether this server could send subscribers' email at all, for the console. */
  get canEmail() {
    return this.mailer.email && this.mailer.link('/') !== undefined
  }

  /**
   * Asks an address to confirm. The answer is the same whether or not it was already subscribed, so the form
   * says nothing about who is; nothing more is sent until the link in the email is opened.
   */
  async subscribe(slug: string, raw: string, ip: string) {
    const page = await this.repo.bySlug(slug)
    if (!page || !this.takes(page)) throw fail(404, 'this page does not take subscriptions')
    const email = raw.trim().toLowerCase()
    if (!z.email().max(254).safeParse(email).success) throw fail(400, 'that is not an email address')
    if ((await this.repo.hit(`status-sub:ip:${ip}`, 3600)) > 10) throw fail(429, 'too many subscriptions from this address; try again in an hour')
    // At most three confirmation emails an hour to one address, however the form is used.
    if ((await this.repo.hit(`status-sub:to:${page.id}:${email}`, 3600)) > 3) return
    const existing = await this.repo.subscriber(page.id, email)
    if (existing?.confirmed) return
    if (!existing && (await this.repo.subscribers(page.id)).length >= 10_000) throw fail(400, 'this page has as many subscribers as it can take')
    const s = existing ?? { email, token: randomBytes(24).toString('base64url'), confirmed: false, created_at: new Date().toISOString() }
    await this.repo.saveSubscriber(page.id, s)
    const m = confirmation(page.title, this.mailer.link(`/status/${page.slug}/confirm?t=${s.token}`)!)
    await this.mailer.mail(email, m.subject, m)
  }

  private async bySubscriber(slug: string, token: string) {
    const found = token.length <= 64 ? await this.repo.bySubscriberToken(token) : null
    const page = found ? await this.repo.byId(found.pageId) : null
    const s = found && page?.slug === slug ? await this.repo.subscriber(page.id, found.email) : null
    if (!page || !s || s.token !== token) throw fail(404, 'this link is no longer valid')
    return { page, s }
  }

  async confirm(slug: string, token: string) {
    const { page, s } = await this.bySubscriber(slug, token)
    if (!s.confirmed) await this.repo.saveSubscriber(page.id, { ...s, confirmed: true })
    return page
  }

  async unsubscribe(slug: string, token: string) {
    const { page, s } = await this.bySubscriber(slug, token)
    await this.repo.removeSubscriber(page.id, s)
    return page
  }

  /** How many confirmed subscribers each page has, for the console (never who they are). */
  async subscriberCounts(pageIds: string[]) {
    return Object.fromEntries(await Promise.all(pageIds.map(async (id) => [id, (await this.repo.subscribers(id)).filter((s) => s.confirmed).length] as const)))
  }

  /** Emails confirmed subscribers about a post, five at a time, in the background. */
  private tell(page: Page, n: Notice) {
    if (!this.takes(page)) return
    const names = new Map(page.components.map((c) => [c.check_id, c.name]))
    const last = n.updates.at(-1)!
    const post = { kind: n.kind, title: n.title, impact: n.impact, status: last.status, message: last.message, starts_at: n.starts_at, ends_at: n.ends_at, components: n.components.map((id) => names.get(id)).filter((x): x is string => !!x) }
    void (async () => {
      const to = (await this.repo.subscribers(page.id)).filter((s) => s.confirmed)
      let failed = 0
      for (let i = 0; i < to.length; i += 5)
        await Promise.all(
          to.slice(i, i + 5).map(async (s) => {
            const unsubscribe = this.mailer.link(`/status/${page.slug}/unsubscribe?t=${s.token}`)!
            const m = update(page.title, post, { page: this.mailer.link(`/status/${page.slug}`)!, unsubscribe })
            // One-click unsubscribe for mail apps (RFC 8058).
            await this.mailer.mail(s.email, m.subject, m, { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }).catch(() => failed++)
          }),
        )
      log.info({ page: page.id, sent: to.length - failed, failed }, 'status page subscribers emailed')
    })()
  }

  // ---------- managing pages ----------

  list(project: string) {
    return this.repo.list(project)
  }

  /** Why a page cannot have its address or domain: taken by another page (in any project), or Opklar's own; else null. */
  async addressProblem(pages: { id: string; slug: string }[], id: string | null, spec: PageSpec) {
    const taken = await this.repo.bySlug(spec.slug)
    if (taken && taken.id !== id) return `/status/${spec.slug} is already in use; choose another address`
    if (spec.domain) {
      const own = this.mailer.link('/')
      if (own && new URL(own).hostname === spec.domain) return 'that is Opklar’s own address: give the status page a host name of its own'
      // Taken when it serves a page other than this one (as saved, before any change of address).
      const holder = (await this.repo.domains()).get(spec.domain)
      if (holder && holder !== pages.find((p) => p.id === id)?.slug) return `${spec.domain} already serves another status page`
    }
    return null
  }

  /** `revive`: a deleted page comes back from the history under the id it had. */
  async save(project: string, id: string | null, spec: PageSpec, revive = false) {
    const pages = await this.repo.list(project)
    if (id && !revive && !pages.some((p) => p.id === id)) throw fail(404, 'no such status page')
    if ((!id || revive) && pages.length >= 20) throw fail(400, 'at most 20 status pages per project')
    const problem = await this.addressProblem(pages, id, spec)
    if (problem) throw fail(problem.startsWith('that is') ? 400 : 409, problem)
    const checks = new Set((await this.uptime.list(project)).map((c) => c.id))
    const missing = spec.components.filter((c) => !checks.has(c.check_id))
    if (missing.length) throw fail(400, 'every component must be one of this project’s uptime checks')
    const key = id ?? crypto.randomUUID()
    await this.repo.save(project, key, spec)
    this.cache.clear()
    await this.refreshDomains()
    return { id: key, project, ...spec }
  }

  /** Host names of status pages' own domains, to the slug each serves: read by the server on every request. */
  readonly domains = new Map<string, string>()
  async refreshDomains() {
    const fresh = await this.repo.domains()
    this.domains.clear()
    for (const [host, slug] of fresh) this.domains.set(host, slug)
  }

  async remove(project: string, id: string) {
    const page = (await this.repo.list(project)).find((p) => p.id === id)
    if (!page) throw fail(404, 'no such status page')
    await this.repo.save(project, id, page, true)
    this.cache.clear()
    await this.refreshDomains()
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
        const checkStatus = !check.enabled || states[i]?.silent ? 'unknown' : (states[i]?.status ?? 'unknown')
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
      repeat: n.repeat && n.repeat !== 'none' ? n.repeat : undefined,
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
      subscribe: this.takes(page) ? `/status/${page.slug}/subscribe` : null,
      updated_at: new Date(now).toISOString(),
    }
  }

  // ---------- incidents and maintenance ----------

  /** A page's notices; repeating maintenance as its occurrence under way or next. */
  async notices(project: string, pageId: string) {
    await this.page(project, pageId)
    const now = Date.now()
    return (await this.repo.notices(project, pageId)).map((n) => (n.kind === 'maintenance' && n.starts_at && n.ends_at ? { ...asOf(n as Notice & { starts_at: string; ends_at: string }, now), first_starts_at: n.starts_at } : n))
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
        : { starts_at: new Date(input.starts_at).toISOString(), ends_at: new Date(input.ends_at).toISOString(), repeat: input.repeat, until: input.until, updates: [{ at: now, message: input.message }] }),
    }
    await this.repo.saveNotice(project, n)
    this.cache.clear()
    this.tell(page, n)
    return n
  }

  async addUpdate(project: string, pageId: string, id: string, input: z.infer<typeof updateSchema>) {
    const n = await this.notice(project, pageId, id)
    if (n.kind === 'incident' && !input.status) throw fail(400, 'an incident update needs a status')
    if (n.kind === 'incident' && latestStatus(n) === 'resolved' && input.status !== 'resolved') throw fail(400, 'this incident is resolved; open a new one')
    const updated: Notice = { ...n, updates: [...n.updates, { at: new Date().toISOString(), ...(n.kind === 'incident' ? { status: input.status } : {}), message: input.message }].slice(-100) }
    await this.repo.saveNotice(project, updated)
    this.cache.clear()
    this.tell(await this.page(project, pageId), updated)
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
