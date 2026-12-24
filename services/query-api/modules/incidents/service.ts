// Incidents: each firing of an alert rule, with what happened around it in order: the alert's own events,
// what people did (acknowledged, silenced, changed the rule), deploys just before, new kinds of exception, and notes.
import { BaseService } from '../../lib/core.ts'
import { fail, type Window } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { AlertService } from '../alerts/service.ts'
import { AccountRepository } from '../auth/repository.ts'
import { DeploymentService } from '../deployments/service.ts'
import { ExceptionService } from '../exceptions/service.ts'
import { episodes } from './episodes.ts'
import { IncidentRepository } from './repository.ts'
import { draft, facts, markdown, type Review } from './review.ts'
import { analyse, byNoise } from './noise.ts'
import type { PanelQuery } from '../dashboards/schema.ts'
import { causeOf } from '../replays/cause.ts'
import { ReplayService } from '../replays/service.ts'
import { UptimeRepository } from '../uptime/repository.ts'

/** What an incident is about: an alert rule, or an uptime check's outage ("uptime:<check>" in the history). */
export type Subject = { id: string; name: string; severity: string; kind: 'alert' | 'uptime'; acked_by?: string; query?: unknown; condition?: unknown }
/** In words, when the rule or check is gone. */
export const deletedName = (ruleId: string) => (ruleId.startsWith('uptime:') ? 'A deleted uptime check' : 'A deleted rule')

const MINUTE = 60_000
/** An episode may have begun before the window and still be firing: look back this far for its start. */
const LOOK_BACK = 7 * 24 * 60 * MINUTE

export type TimelineItem = { at: string; kind: 'fired' | 'grew' | 'resolved' | 'nodata' | 'action' | 'deploy' | 'exception' | 'note'; text: string; actor?: string; link?: Record<string, string>; bad?: boolean }

/** What an audit entry on the rule means, in words. */
function actionText(action: string) {
  const [method, path] = action.split(' ')
  if (path?.endsWith('/ack')) return 'acknowledged it'
  if (path?.endsWith('/run')) return 'ran the check by hand'
  if (path?.startsWith('/v1/uptime/') && method === 'PUT') return 'changed the check'
  if (path?.startsWith('/v1/uptime/') && method === 'DELETE') return 'deleted the check'
  if (path?.endsWith('/silence')) return method === 'DELETE' ? 'ended the silence' : 'silenced it'
  if (path?.endsWith('/test')) return 'sent a test notification'
  if (method === 'PUT') return 'changed the rule'
  if (method === 'DELETE') return 'deleted the rule'
  return action
}

@Service(IncidentRepository, AlertService, DeploymentService, ExceptionService, UptimeRepository, ReplayService, AccountRepository)
export class IncidentService extends BaseService<IncidentRepository> {
  private readonly alerts: AlertService
  private readonly deployments: DeploymentService
  private readonly exceptions: ExceptionService
  private readonly uptime: UptimeRepository
  private readonly replays: ReplayService
  private readonly accounts: AccountRepository

  constructor(repo: IncidentRepository, alerts: AlertService, deployments: DeploymentService, exceptions: ExceptionService, uptime: UptimeRepository, replays: ReplayService, accounts: AccountRepository) {
    super(repo)
    this.accounts = accounts
    this.replays = replays
    this.alerts = alerts
    this.deployments = deployments
    this.exceptions = exceptions
    this.uptime = uptime
  }

  /** Every alert rule and uptime check incidents can be about, by their id in the history. */
  private async subjects(project: string): Promise<Map<string, Subject>> {
    const [rules, checks] = await Promise.all([this.alerts.list(project), this.uptime.list(project)])
    const states = await this.uptime.states(checks)
    const out = new Map<string, Subject>()
    for (const r of rules) out.set(r.id, { id: r.id, name: r.name, severity: r.severity ?? 'warning', kind: 'alert', acked_by: r.state?.acked_by, query: r.query, condition: r.condition })
    for (const [i, c] of checks.entries()) out.set(`uptime:${c.id}`, { id: c.id, name: c.name, severity: c.severity, kind: 'uptime', acked_by: states[i]?.acked_by })
    return out
  }

  /** Incidents open in the window or that touched it: still firing first, then newest. */
  async list(project: string, w: Window) {
    const [events, subjects] = await Promise.all([this.repo.events(project, { from: w.from - LOOK_BACK, to: w.to }), this.subjects(project)])
    return episodes(events)
      .filter((e) => Date.parse(e.started) < w.to && (!e.ended || Date.parse(e.ended) >= w.from))
      .slice(0, 500)
      .map((e) => {
        const r = subjects.get(e.rule_id)
        return { ...e, rule: r ? { id: r.id, name: r.name, severity: r.severity, kind: r.kind } : null, acked_by: !e.ended ? r?.acked_by : undefined }
      })
  }

  /** An incident by its id: when it was, and the rule or check it is about. */
  private async episode(project: string, id: string) {
    const m = /^(.+)~(\d{10,16})$/.exec(id)
    if (!m) throw fail(404, 'no such incident')
    const [rule, started] = [m[1]!, Number(m[2])]
    const now = Date.now()
    const ep = episodes(await this.repo.events(project, { from: started, to: now + MINUTE }, rule)).find((e) => Date.parse(e.started) === started)
    if (!ep) throw fail(404, 'no such incident')
    return { ep, rule, started, end: ep.ended ? Date.parse(ep.ended) : now }
  }

  /** Replays of the people it touched, by what its rule watches now. */
  async touched(project: string, id: string) {
    const [{ rule, started, end }, subjects] = await Promise.all([this.episode(project, id), this.subjects(project)])
    const r = subjects.get(rule)
    const condition = r?.condition as { type: string; window_minutes?: number } | undefined
    // What made it fire came before it did, by up to the rule's window. Of a long one, the last week.
    const from = Math.max(started - (condition?.window_minutes ?? 10) * MINUTE, end - LOOK_BACK)
    return this.replays.touched(project, causeOf(r?.query as PanelQuery | undefined, condition), { from, to: end })
  }

  /** One incident, and its timeline. */
  async get(project: string, id: string) {
    const { ep, rule, started, end } = await this.episode(project, id)
    const [events, actions, deploys, fresh, notes, subjects] = await Promise.all([
      this.repo.events(project, { from: started, to: end + 1 }, rule),
      this.repo.actions(project, rule, { from: started - 10 * MINUTE, to: end + 10 * MINUTE }),
      // Deploys in the hour before are the usual suspects.
      this.deployments.list(project, { from: started - 60 * MINUTE, to: end }).catch(() => []),
      this.exceptions.newGroups(project, { from: started - 30 * MINUTE, to: end }, {}).catch(() => []),
      this.repo.notes(project, id),
      this.subjects(project),
    ])
    const timeline: TimelineItem[] = []
    let firstSeen = false
    for (const e of events) {
      if (e.state === 'firing') {
        timeline.push({ at: e.at, kind: firstSeen ? 'grew' : 'fired', text: e.message, bad: true })
        firstSeen = true
      } else timeline.push({ at: e.at, kind: e.state === 'ok' ? 'resolved' : 'nodata', text: e.message })
    }
    for (const a of actions) timeline.push({ at: a.at, kind: 'action', text: `${actionText(a.action)}${a.outcome === 'ok' ? '' : ` (${a.outcome})`}`, actor: a.actor })
    for (const d of deploys)
      timeline.push({ at: d.at, kind: 'deploy', text: `${d.back ? `Back to ${d.service} ${d.version}` : `${d.service} ${d.version} deployed`}${d.verdict?.verdict === 'worse' ? ', and made things worse' : ''}`, link: { service: d.service }, bad: d.verdict?.verdict === 'worse' })
    for (const g of fresh) timeline.push({ at: g.first_seen, kind: 'exception', text: `New: ${g.g_type} in ${g.g_service} (${g.events}): ${g.last_message.slice(0, 200)}`, link: { fingerprint: g.fingerprint }, bad: true })
    for (const n of notes) timeline.push({ at: n.at, kind: 'note', text: n.text, actor: n.author })
    timeline.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    const r = subjects.get(rule)
    return {
      incident: { ...ep, rule: r ? { id: r.id, name: r.name, severity: r.severity, kind: r.kind, query: r.query, condition: r.condition } : null, acked_by: !ep.ended ? r?.acked_by : undefined },
      timeline,
    }
  }

  async addNote(project: string, id: string, author: { id: string; email: string }, text: string) {
    await this.get(project, id)
    await this.repo.addNote(project, id, author, text)
    return { at: new Date().toISOString(), kind: 'note' as const, text, actor: author.email }
  }

  /** The saved review, or a draft from the timeline; with the facts, and the whole as Markdown. */
  async review(project: string, id: string) {
    const [{ incident, timeline: items }, saved, members] = await Promise.all([this.get(project, id), this.repo.review(project, id), this.accounts.members(project)])
    const names = new Map(members.map((m) => [m.email, m.name]))
    const timeline = items.map((t) => ({ ...t, ...(t.actor && { actor: names.get(t.actor) || t.actor }) }))
    const name = incident.rule?.name ?? deletedName(incident.rule_id)
    const severity = incident.rule?.severity ?? 'warning'
    const f = facts(incident, timeline)
    const review: Review = saved ? JSON.parse(saved.body) : draft(name, severity, incident.rule_id.startsWith('uptime:') ? 'uptime' : 'alert', f, timeline)
    return { saved: !!saved, updated_at: saved?.updated_at ?? null, author: saved?.author ?? null, review, facts: f, markdown: markdown(name, severity, f, review, timeline) }
  }

  async saveReview(project: string, id: string, author: string, review: Review) {
    await this.get(project, id)
    await this.repo.saveReview(project, id, author, JSON.stringify(review))
    return this.review(project, id)
  }

  /**
   * Action items from every review: what is still to do (or all), each with its incident. Open ones first, then
   * by the incident, newest first.
   */
  async actions(project: string, status: 'open' | 'done' | 'all') {
    const [reviews, subjects] = await Promise.all([this.repo.allReviews(project), this.subjects(project)])
    const names = new Map([...subjects].map(([id, r]) => [id, { name: r.name, severity: r.severity, kind: r.kind }]))
    const items = reviews.flatMap((r) => {
      const [rule, started] = [r.incident.slice(0, r.incident.lastIndexOf('~')), Number(r.incident.slice(r.incident.lastIndexOf('~') + 1))]
      const review = JSON.parse(r.body) as Review
      return review.actions.map((a, index) => ({ ...a, index, incident: r.incident, rule: names.get(rule) ?? null, started: new Date(started).toISOString() }))
    })
    return items
      .filter((a) => status === 'all' || (status === 'done') === a.done)
      .sort((a, b) => Number(a.done) - Number(b.done) || Date.parse(b.started) - Date.parse(a.started) || a.index - b.index)
  }

  /** Ticks an action item done, or opens it again, from the list: a new save of its review. */
  async setActionDone(project: string, id: string, index: number, done: boolean, author: string) {
    const saved = await this.repo.review(project, id)
    if (!saved) throw fail(404, 'this incident has no saved review')
    const review = JSON.parse(saved.body) as Review
    const item = review.actions[index]
    if (!item) throw fail(404, 'no such action item')
    if (item.done !== done) {
      item.done = done
      await this.repo.saveReview(project, id, author, JSON.stringify(review))
    }
    return { ...item, index }
  }

  /**
   * Alert noise over the last `days`: each rule's incidents, how briefly they lasted, whether anyone acted, how
   * much of the time it fired; a verdict and what to change. Noisiest first.
   */
  async noise(project: string, days: number) {
    const to = Date.now()
    const period = { from: to - days * 86_400_000, to }
    const [events, rules, acks, noted, reviews, changes] = await Promise.all([
      this.repo.events(project, { from: period.from - LOOK_BACK, to }),
      this.alerts.list(project),
      this.repo.acks(project, period),
      this.repo.incidentsWithNotes(project),
      this.repo.allReviews(project),
      this.repo.ruleChanges(project),
    ])
    const reviewed = new Set(reviews.map((r) => r.incident))
    const all = episodes(events).filter((e) => !e.ended || Date.parse(e.ended) >= period.from)
    const acted = (e: (typeof all)[number]) =>
      noted.has(e.id) || reviewed.has(e.id) || acks.some((a) => a.rule === e.rule_id && Date.parse(a.at) >= Date.parse(e.started) && Date.parse(a.at) <= (e.ended ? Date.parse(e.ended) : to))
    const out = []
    for (const r of rules) {
      const eps = all.filter((e) => e.rule_id === r.id)
      // The measure's spread, only where a threshold could be suggested: a rule that fired, by a threshold.
      const values = eps.length && r.condition.type === 'threshold' ? await this.alerts.percentiles(project, r, period.from, to).catch(() => null) : null
      const a = analyse(r.id, eps, acted, period, r.condition, values, changes.get(r.id))
      // A rule already off is not offered "turn it off".
      if (!r.enabled && a.change?.enabled === false) a.change = null
      out.push({ ...a, rule: { id: r.id, name: r.name, severity: r.severity ?? 'warning', enabled: r.enabled }, values })
    }
    return out.sort(byNoise)
  }
}
