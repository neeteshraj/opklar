// A project's whole setup as one JSON file: dashboards, alert rules, on-call schedules and routes, uptime checks,
// SLOs and status pages. Export writes names where the parts refer to each other; import checks every part and
// every reference first, then saves, in the order the references need. A kind left out of a file is left alone.
import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { exported, type Plan, plan } from '../../lib/transfer.ts'
import { Service } from '../../../shared/di.ts'
import { AlertRepository } from '../alerts/repository.ts'
import { type RouteSpec, routeSchema, type ScheduleSpec, scheduleSchema } from '../alerts/oncall.ts'
import { OncallService } from '../alerts/oncall-service.ts'
import { AlertService } from '../alerts/service.ts'
import { DashboardService } from '../dashboards/service.ts'
import { dashboardSchema, type DashboardSpec } from '../dashboards/schema.ts'
import { sloSchema, type SloSpec } from '../slos/schema.ts'
import { SloService } from '../slos/service.ts'
import { pageSchema, type PageSpec } from '../status/schema.ts'
import { StatusService } from '../status/service.ts'
import { UptimeService } from '../uptime/service.ts'
import { exportChecks } from '../uptime/transfer.ts'
import { checkSchema, type CheckSpec } from '../uptime/schema.ts'
import { ruleSchema } from '../alerts/schema.ts'
import { UptimeRepository } from '../uptime/repository.ts'
import { idsToNames, Refs } from './references.ts'

export const PROJECT_FORMAT = 'opklar.project/1'
const KINDS = ['dashboards', 'alert_rules', 'schedules', 'routes', 'uptime_checks', 'slos', 'status_pages'] as const

type Ok<S> = Exclude<Plan<S>, { errors: string[] }>
const counts = (p: { creates: unknown[]; updates: unknown[] }) => ({ created: p.creates.length, updated: p.updates.length })

@Service(DashboardService, AlertService, AlertRepository, OncallService, UptimeService, UptimeRepository, SloService, StatusService)
export class ConfigurationService extends BaseService<DashboardService> {
  private readonly alerts: AlertService
  private readonly alertRepo: AlertRepository
  private readonly oncall: OncallService
  private readonly uptime: UptimeService
  private readonly uptimeRepo: UptimeRepository
  private readonly slos: SloService
  private readonly status: StatusService

  constructor(dashboards: DashboardService, alerts: AlertService, alertRepo: AlertRepository, oncall: OncallService, uptime: UptimeService, uptimeRepo: UptimeRepository, slos: SloService, status: StatusService) {
    super(dashboards)
    this.alerts = alerts
    this.alertRepo = alertRepo
    this.oncall = oncall
    this.uptime = uptime
    this.uptimeRepo = uptimeRepo
    this.slos = slos
    this.status = status
  }

  async export(project: string) {
    const [dashboards, rules, schedules, routes, checks, slos, pages] = await Promise.all([
      this.repo.list(project),
      this.alerts.exportAll(project),
      this.alertRepo.oncall(project, 'schedule'),
      this.alertRepo.oncall(project, 'route'),
      this.uptimeRepo.list(project),
      this.slos.specs(project),
      this.status.list(project),
    ])
    const scheduleNames = new Map(schedules.map((s) => [s.id, s.name]))
    const checkNames = new Map(checks.map((c) => [c.id, c.name]))
    return {
      format: PROJECT_FORMAT,
      dashboards: (await Promise.all(dashboards.map((d) => this.repo.get(project, d.id))))
        .map(({ title, description, panels, variables }) => ({ title, description, panels, variables }))
        .sort((a, b) => a.title.localeCompare(b.title)),
      alert_rules: rules.rules,
      schedules: exported('', schedules, 'items').items,
      routes: exported('', routes, 'items').items.map((r) => idsToNames(r, 'schedule_id', 'schedule', scheduleNames)),
      uptime_checks: exportChecks(checks).checks,
      slos: exported('', slos, 'items').items.map((s) => (s.kind === 'uptime' ? idsToNames(s, 'check_id', 'check', checkNames) : s)),
      status_pages: pages
        .map(({ id: _, project: __, ...p }) => ({ ...p, components: p.components.map((c) => idsToNames(c, 'check_id', 'check', checkNames)) }))
        .sort((a, b) => a.slug.localeCompare(b.slug)),
    }
  }

  /**
   * Checks every part of the file and every reference in it, then saves; nothing is saved if anything is wrong.
   * A part the same as the one there is left as it is. A dry run says what would happen, and saves nothing.
   */
  async import(project: string, raw: unknown, dryRun = false) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail(400, `expected an object with ${KINDS.join(', ')}, as export writes it`)
    const file = raw as Record<string, unknown>
    if (!KINDS.some((k) => k in file)) throw fail(400, `nothing to import: the file has none of ${KINDS.join(', ')}`)
    const has = (k: (typeof KINDS)[number]) => Array.isArray(file[k])
    const refs = new Refs()
    const swap = (k: string, from: string, to: string) => (Array.isArray(file[k]) ? (file[k] as unknown[]).map((x) => refs.swap(x, from, to)) : file[k])
    const pageItems = Array.isArray(file.status_pages)
      ? (file.status_pages as unknown[]).map((p) => (p && typeof p === 'object' && Array.isArray((p as { components?: unknown }).components) ? { ...p, components: (p as { components: unknown[] }).components.map((c) => refs.swap(c, 'check', 'check_id')) } : p))
      : undefined

    const [dashboards, schedules, routes, slos, pages, checks] = await Promise.all([
      this.repo.list(project),
      this.alertRepo.oncall(project, 'schedule'),
      this.alertRepo.oncall(project, 'route'),
      this.slos.specs(project),
      this.status.list(project),
      this.uptimeRepo.list(project),
    ])
    const plans = {
      dashboards: has('dashboards') ? plan(file, 'dashboards', dashboardSchema, dashboards.map((d) => ({ id: d.id, name: d.title })), 200, 'dashboards', undefined, (d) => d.title) : null,
      alert_rules: has('alert_rules') ? await this.alerts.planImport(project, file, 'alert_rules') : null,
      schedules: has('schedules') ? plan(file, 'schedules', scheduleSchema, schedules, 100, 'schedules') : null,
      routes: has('routes') ? plan({ routes: swap('routes', 'schedule', 'schedule_id') }, 'routes', routeSchema, routes, 100, 'routes') : null,
      uptime_checks: has('uptime_checks') ? await this.uptime.planImport(project, file, 'uptime_checks') : null,
      slos: has('slos') ? plan({ slos: swap('slos', 'check', 'check_id') }, 'slos', sloSchema, slos, 200, 'SLOs') : null,
      status_pages: has('status_pages') ? plan({ status_pages: pageItems }, 'status_pages', pageSchema, pages.map((p) => ({ id: p.id, name: p.slug })), 20, 'status pages', undefined, (p) => p.slug) : null,
    }
    const errors = Object.values(plans).flatMap((p) => (p && 'errors' in p ? p.errors : []))
    for (const k of KINDS) if (k in file && !has(k)) errors.push(`${k}: expected a list`)

    // References: to what the file brings, or to what the project has.
    const ok = <S>(p: Plan<S> | null) => (p && !('errors' in p) ? (p as Ok<S>) : null)
    const all = <S>(p: Ok<S> | null) => (p ? [...p.creates, ...p.updates.map((u) => u.spec)] : [])
    const scheduleNames = new Set([...schedules.map((s) => s.name), ...all(ok(plans.schedules)).map((s) => s.name)])
    const checkNames = new Set([...checks.map((c) => c.name), ...all(ok(plans.uptime_checks) as Ok<{ name: string }> | null).map((c) => c.name)])
    for (const name of refs.unknown(all(ok(plans.routes)).map((r) => r.schedule_id), scheduleNames)) errors.push(`routes: no schedule called "${name}" in the file or the project`)
    for (const name of refs.unknown(all(ok(plans.slos)).map((s) => s.check_id), checkNames)) errors.push(`slos: no uptime check called "${name}" in the file or the project`)
    for (const name of refs.unknown(all(ok(plans.status_pages)).flatMap((p) => p.components.map((c) => c.check_id)), checkNames)) errors.push(`status_pages: no uptime check called "${name}" in the file or the project`)
    // A page's address and domain are the whole server's: taken elsewhere, it cannot be had here.
    const pagePlan = ok(plans.status_pages)
    for (const { id, spec } of [...(pagePlan?.creates ?? []).map((spec) => ({ id: null, spec })), ...(pagePlan?.updates ?? [])]) {
      const problem = await this.status.addressProblem(pages, id, spec)
      if (problem) errors.push(`status_pages (${spec.slug}): ${problem}`)
    }
    if (errors.length) throw fail(400, errors.slice(0, 20).join('; '))

    // What is already as the file has it: the project's own parts, as export writes them, through the same
    // schemas and the same reference marks, compared with the file's.
    const current = await this.export(project)
    const canon = (schema: { parse: (v: unknown) => unknown }, item: unknown) => JSON.stringify(schema.parse(item))
    const swapped = (item: unknown, from: string, to: string) => refs.swap(item, from, to)
    const pageSwapped = (p: { components: unknown[] }) => ({ ...p, components: p.components.map((c) => refs.swap(c, 'check', 'check_id')) })
    const sameAs = <S>(p: Ok<S> | null, items: unknown[], nameOf: (x: Record<string, unknown>) => string, toCanon: (x: unknown) => string) => {
      if (!p) return p
      const now = new Map(items.map((x) => [nameOf(x as Record<string, unknown>), toCanon(x)]))
      const kept = p.updates.filter((u) => now.get(nameOf(u.spec as Record<string, unknown>)) !== JSON.stringify(u.spec))
      return { ...p, updates: kept, unchanged: p.updates.filter((u) => !kept.includes(u)).map((u) => nameOf(u.spec as Record<string, unknown>)) }
    }
    const byName = (x: Record<string, unknown>) => String(x.name)
    const work = {
      dashboards: sameAs(ok(plans.dashboards), current.dashboards, (x) => String(x.title), (x) => canon(dashboardSchema, x)),
      alert_rules: sameAs(ok(plans.alert_rules), current.alert_rules, byName, (x) => canon(ruleSchema, x)),
      schedules: sameAs(ok(plans.schedules), current.schedules, byName, (x) => canon(scheduleSchema, x)),
      routes: sameAs(ok(plans.routes), current.routes, byName, (x) => canon(routeSchema, swapped(x, 'schedule', 'schedule_id'))),
      uptime_checks: sameAs(ok(plans.uptime_checks) as Ok<CheckSpec> | null, current.uptime_checks, byName, (x) => canon(checkSchema, x)),
      slos: sameAs(ok(plans.slos), current.slos, byName, (x) => canon(sloSchema, swapped(x, 'check', 'check_id'))),
      status_pages: sameAs(pagePlan, current.status_pages, (x) => String(x.slug), (x) => canon(pageSchema, pageSwapped(x as { components: unknown[] }))),
    }
    const missingSecrets = (ok(plans.uptime_checks) as { missingSecrets?: string[] } | null)?.missingSecrets ?? []

    if (dryRun) {
      const names = (k: (typeof KINDS)[number], list: unknown[]) => list.map((x) => String((x as Record<string, unknown>)[k === 'dashboards' ? 'title' : k === 'status_pages' ? 'slug' : 'name']))
      const report: Record<string, unknown> = {}
      for (const k of KINDS) {
        const w = work[k] as { creates: unknown[]; updates: { spec: unknown }[]; unchanged: string[] } | null
        if (w) report[k] = { create: names(k, w.creates), update: names(k, w.updates.map((u) => u.spec)), unchanged: w.unchanged }
      }
      return { dry_run: true, ...report, left_alone: KINDS.filter((k) => !has(k)), missing_secrets: missingSecrets }
    }

    // Saved in the order references need: schedules before routes, checks before SLOs and pages.
    const out: Record<string, unknown> = {}
    const counted = (w: { creates: unknown[]; updates: unknown[]; unchanged: string[] }) => ({ ...counts(w), unchanged: w.unchanged.length })
    const s = work.schedules
    if (s) {
      for (const spec of s.creates) await this.oncall.saveSchedule(project, null, spec as ScheduleSpec)
      for (const u of s.updates) await this.oncall.saveSchedule(project, u.id, u.spec as ScheduleSpec)
      out.schedules = counted(s)
    }
    const scheduleIds = new Map((await this.alertRepo.oncall(project, 'schedule')).map((x) => [x.name, x.id]))
    const r = work.routes
    if (r) {
      const fix = (spec: RouteSpec) => ({ ...spec, schedule_id: refs.resolve(spec.schedule_id, scheduleIds) })
      for (const spec of r.creates) await this.oncall.saveRoute(project, null, fix(spec))
      for (const u of r.updates) await this.oncall.saveRoute(project, u.id, fix(u.spec))
      out.routes = counted(r)
    }
    const c = work.uptime_checks
    if (c) out.uptime_checks = { ...(await this.uptime.applyImport(project, { ...c, missingSecrets })), unchanged: c.unchanged.length }
    const checkIds = new Map((await this.uptimeRepo.list(project)).map((x) => [x.name, x.id]))
    const a = work.alert_rules
    if (a) out.alert_rules = { ...(await this.alerts.applyImport(project, a)), unchanged: a.unchanged.length }
    const d = work.dashboards
    if (d) {
      for (const spec of d.creates) await this.repo.create(project, spec as DashboardSpec)
      for (const u of d.updates) await this.repo.update(project, u.id, u.spec as DashboardSpec)
      out.dashboards = counted(d)
    }
    const o = work.slos
    if (o) {
      const fix = (spec: SloSpec) => (spec.kind === 'uptime' ? { ...spec, check_id: refs.resolve(spec.check_id, checkIds) ?? undefined } : spec)
      for (const spec of o.creates) await this.slos.create(project, fix(spec))
      for (const u of o.updates) await this.slos.update(project, u.id, fix(u.spec))
      out.slos = counted(o)
    }
    const p = work.status_pages
    if (p) {
      const fix = (spec: PageSpec) => ({ ...spec, components: spec.components.map((x) => ({ ...x, check_id: refs.resolve(x.check_id, checkIds) ?? x.check_id })) })
      for (const spec of p.creates) await this.status.save(project, null, fix(spec))
      for (const u of p.updates) await this.status.save(project, u.id, fix(u.spec))
      out.status_pages = counted(p)
    }
    return out
  }
}
