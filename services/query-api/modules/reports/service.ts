// The weekly reliability report: gathered from incidents, acknowledgements, deploys and review action items;
// sent by email on the day and hour each project chooses.
import { log } from '../../../shared/runtime.ts'
import { Service } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { Notifier } from '../alerts/notifier.ts'
import { AccountRepository } from '../auth/repository.ts'
import { DeploymentService } from '../deployments/service.ts'
import { IncidentRepository } from '../incidents/repository.ts'
import { IncidentService } from '../incidents/service.ts'
import { dueAt, render, type ReportInput } from './report.ts'
import { ReportRepository, type WeeklySettings } from './repository.ts'

const WEEK = 7 * 86_400_000

@Service(ReportRepository, IncidentService, IncidentRepository, DeploymentService, AccountRepository, Notifier)
export class ReportService {
  private readonly repo: ReportRepository
  private readonly incidents: IncidentService
  private readonly incidentRepo: IncidentRepository
  private readonly deployments: DeploymentService
  private readonly accounts: AccountRepository
  private readonly notifier: Notifier

  constructor(repo: ReportRepository, incidents: IncidentService, incidentRepo: IncidentRepository, deployments: DeploymentService, accounts: AccountRepository, notifier: Notifier) {
    this.repo = repo
    this.incidents = incidents
    this.incidentRepo = incidentRepo
    this.deployments = deployments
    this.accounts = accounts
    this.notifier = notifier
  }

  async settings(project: string) {
    return { ...(await this.repo.settings(project)), email: !!this.notifier.email }
  }

  async save(project: string, s: WeeklySettings) {
    if (s.enabled && !this.notifier.email) throw fail(400, 'email is not set up on this server (set SMTP_URL)')
    const before = await this.repo.settings(project)
    await this.repo.save(project, s)
    // Turned on now: the first report goes at the next due time, not at once for a week already past.
    if (s.enabled && !before.enabled) await this.repo.setSent(project, Date.now())
    return this.settings(project)
  }

  /** The week up to `to`, gathered. */
  async gather(project: string, to = Date.now()): Promise<ReportInput> {
    const w = { from: to - WEEK, to }
    const [p, incidents, acks, deploys, actions] = await Promise.all([
      this.accounts.project(project),
      this.incidents.list(project, w),
      this.incidentRepo.acks(project, w),
      this.deployments.list(project, w).catch(() => []),
      this.incidents.actions(project, 'open'),
    ])
    return {
      project: p?.name ?? project,
      projectId: project,
      console: this.notifier.link('') ?? '',
      from: w.from,
      to,
      // Only incidents that began this week; time to acknowledge from the first ack while it fired.
      incidents: incidents
        .filter((i) => Date.parse(i.started) >= w.from)
        .map((i) => {
          const start = Date.parse(i.started)
          const end = i.ended ? Date.parse(i.ended) : to
          const ack = acks.find((a) => a.rule === i.rule_id && Date.parse(a.at) >= start && Date.parse(a.at) <= end)
          return { name: i.rule?.name ?? 'A deleted rule', severity: i.rule?.severity ?? 'warning', started: i.started, ended: i.ended, to_ack: ack ? Date.parse(ack.at) - start : null }
        }),
      worse_deploys: deploys.filter((d) => d.verdict?.verdict === 'worse').map((d) => ({ service: d.service, version: d.version, at: d.at })),
      open_actions: actions.map((a) => ({ text: a.text, owner: a.owner, incident: `${a.rule?.name ?? 'A deleted rule'}, ${a.started.slice(0, 10)}` })),
    }
  }

  async preview(project: string, to = Date.now()) {
    return render(await this.gather(project, to))
  }

  /** Sends this project's report to its recipients now. */
  async send(project: string, to = Date.now()) {
    const s = await this.repo.settings(project)
    if (!this.notifier.email) throw fail(400, 'email is not set up on this server (set SMTP_URL)')
    if (!s.recipients.length) throw fail(400, 'add someone to send the report to first')
    const mail = await this.preview(project, to)
    const failed: string[] = []
    for (const to of s.recipients) await this.notifier.mail(to, mail.subject, { text: mail.text, html: mail.html }).catch(() => failed.push(to))
    if (failed.length === s.recipients.length) throw fail(502, 'the mail server refused the report')
    return { sent: s.recipients.length - failed.length, failed }
  }

  /** Every `seconds`, the reports now due; a lock lets one replica send. Returns a stop function. */
  startScheduler(seconds = 300) {
    const timer = setInterval(async () => {
      try {
        if (!this.notifier.email || !(await this.repo.lock(seconds - 1))) return
        const now = Date.now()
        for (const project of await this.repo.projects()) {
          const s = await this.repo.settings(project)
          const due = dueAt(now, s.weekday, s.hour)
          if (!s.enabled || (await this.repo.lastSent(project)) >= due) continue
          // Marked first: a failure is logged, not retried every five minutes all week.
          await this.repo.setSent(project, now)
          await this.send(project).catch((err: Error) => log.warn({ project, err: err.message }, 'weekly report not sent'))
        }
      } catch (err) {
        log.warn({ err: (err as Error).message }, 'weekly reports failed')
      }
    }, seconds * 1000)
    timer.unref()
    return () => clearInterval(timer)
  }
}
