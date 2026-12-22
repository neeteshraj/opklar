// The setup history, and restoring a version from it: the settings a change left (or, for a deletion, those
// before it) saved again through the same path as any save, so they are checked, take effect as an edit would,
// and are themselves a change in the history. A deleted item comes back under the id it had, so what points at
// it (a route at its schedule, a status page at its checks) points at it again.
import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import type { ChangeKind } from '../../lib/history.ts'
import { Service } from '../../../shared/di.ts'
import { routeSchema, scheduleSchema } from '../alerts/oncall.ts'
import { OncallService } from '../alerts/oncall-service.ts'
import { AlertRepository } from '../alerts/repository.ts'
import { ruleSchema } from '../alerts/schema.ts'
import { AlertService } from '../alerts/service.ts'
import { dashboardSchema } from '../dashboards/schema.ts'
import { DashboardService } from '../dashboards/service.ts'
import { sloSchema } from '../slos/schema.ts'
import { SloService } from '../slos/service.ts'
import { pageSchema } from '../status/schema.ts'
import { StatusService } from '../status/service.ts'
import { UptimeRepository } from '../uptime/repository.ts'
import { checkSchema } from '../uptime/schema.ts'
import { UptimeService } from '../uptime/service.ts'
import { HistoryRepository } from './repository.ts'

const parse = (s: string) => (s ? (JSON.parse(s) as unknown) : null)

@Service(HistoryRepository, AlertService, AlertRepository, OncallService, UptimeService, UptimeRepository, DashboardService, SloService, StatusService)
export class HistoryService extends BaseService<HistoryRepository> {
  private readonly alerts: AlertService
  private readonly alertRepo: AlertRepository
  private readonly oncall: OncallService
  private readonly uptime: UptimeService
  private readonly uptimeRepo: UptimeRepository
  private readonly dashboards: DashboardService
  private readonly slos: SloService
  private readonly status: StatusService

  constructor(repo: HistoryRepository, alerts: AlertService, alertRepo: AlertRepository, oncall: OncallService, uptime: UptimeService, uptimeRepo: UptimeRepository, dashboards: DashboardService, slos: SloService, status: StatusService) {
    super(repo)
    this.alerts = alerts
    this.alertRepo = alertRepo
    this.oncall = oncall
    this.uptime = uptime
    this.uptimeRepo = uptimeRepo
    this.dashboards = dashboards
    this.slos = slos
    this.status = status
  }

  async list(project: string, f: { kind?: string; id?: string; before?: number; limit: number }) {
    const rows = await this.repo.changes(project, f)
    return {
      changes: rows.map((r) => ({ ...r, before: parse(r.before), after: parse(r.after) })),
      // The next page: changes before the last one here.
      next: rows.length === f.limit ? rows.at(-1)!.at : null,
    }
  }

  /** Saves the version a change recorded: what it left, or what a deletion removed. */
  async restore(project: string, kind: ChangeKind, id: string, at: string) {
    const row = await this.repo.change(project, kind, id, at)
    if (!row) throw fail(404, 'no such change')
    const raw = parse(row.action === 'deleted' ? row.before : row.after)
    if (!raw) throw fail(400, 'that change left nothing to restore')
    // Checked as a save would be: a version from before a change in what settings allow says what no longer fits.
    const check = <T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }) => {
      const r = schema.safeParse(raw)
      if (!r.success) {
        const issue = r.error.issues[0]!
        throw fail(400, `that version no longer fits: ${issue.path.join('.') || 'settings'}: ${issue.message}`)
      }
      return r.data
    }
    switch (kind) {
      case 'alert_rule': {
        const spec = check(ruleSchema)
        if (await this.alertRepo.find(project, id)) await this.alerts.update(project, id, spec)
        else await this.alerts.create(project, spec, id)
        break
      }
      case 'schedule':
      case 'route': {
        const spec = kind === 'schedule' ? check(scheduleSchema) : check(routeSchema)
        const exists = (await this.alertRepo.oncall(project, kind)).some((x) => x.id === id)
        if (kind === 'schedule') await this.oncall.saveSchedule(project, id, spec as never, !exists)
        else await this.oncall.saveRoute(project, id, spec as never, !exists)
        break
      }
      case 'uptime_check': {
        const spec = check(checkSchema)
        if (await this.uptimeRepo.get(project, id)) await this.uptime.update(project, id, spec)
        else await this.uptime.create(project, spec, id)
        break
      }
      case 'dashboard': {
        const spec = check(dashboardSchema)
        const exists = await this.dashboards.get(project, id).then(() => true, () => false)
        if (exists) await this.dashboards.update(project, id, spec)
        else await this.dashboards.create(project, spec, id)
        break
      }
      case 'slo': {
        const spec = check(sloSchema)
        if ((await this.slos.specs(project)).some((s) => s.id === id)) await this.slos.update(project, id, spec)
        else await this.slos.create(project, spec, id)
        break
      }
      case 'status_page': {
        const spec = check(pageSchema)
        const exists = (await this.status.list(project)).some((p) => p.id === id)
        await this.status.save(project, id, spec, !exists)
        break
      }
    }
    return { restored: row.name, kind, id, from: row.at }
  }
}
