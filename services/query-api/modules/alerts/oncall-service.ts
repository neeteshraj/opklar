import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { onCall, type RouteSpec, type ScheduleSpec } from './oncall.ts'
import { AlertRepository } from './repository.ts'

/** Schedules (with who is on call now) and routes, for the console's On-call page. */
@Service(AlertRepository)
export class OncallService extends BaseService<AlertRepository> {
  async overview(project: string) {
    const [schedules, routes] = await Promise.all([this.repo.oncall(project, 'schedule'), this.repo.oncall(project, 'route')])
    return {
      schedules: schedules.sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ ...s, now: onCall(s) })),
      routes: routes.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
    }
  }

  /** `revive`: a deleted schedule or route comes back from the history under the id it had. */
  async saveSchedule(project: string, id: string | null, spec: ScheduleSpec, revive = false) {
    if (id && !revive) await this.must(project, 'schedule', id)
    // Overrides that ended more than a week ago have done their work.
    spec = { ...spec, overrides: (spec.overrides ?? []).filter((o) => Date.parse(o.to) > Date.now() - 7 * 86_400_000) }
    const key = id ?? crypto.randomUUID()
    await this.repo.saveOncall(project, 'schedule', key, spec)
    return { id: key, ...spec, now: onCall(spec) }
  }

  async saveRoute(project: string, id: string | null, spec: RouteSpec, revive = false) {
    if (id && !revive) await this.must(project, 'route', id)
    if (spec.schedule_id && !(await this.repo.oncall(project, 'schedule')).some((s) => s.id === spec.schedule_id)) throw fail(400, 'no schedule with that id')
    const key = id ?? crypto.randomUUID()
    // New routes go last unless placed.
    const position = id || spec.position ? spec.position : (await this.repo.oncall(project, 'route')).reduce((m, r) => Math.max(m, r.position + 1), 0)
    await this.repo.saveOncall(project, 'route', key, { ...spec, position })
    return { id: key, ...spec, position }
  }

  async remove(project: string, kind: 'schedule' | 'route', id: string) {
    const { id: _, ...spec } = await this.must(project, kind, id)
    if (kind === 'schedule' && (await this.repo.oncall(project, 'route')).some((r) => r.schedule_id === id)) throw fail(409, 'a route still sends to this schedule')
    await this.repo.saveOncall(project, kind, id, spec as ScheduleSpec | RouteSpec, true)
  }

  private async must(project: string, kind: 'schedule' | 'route', id: string) {
    const found = (await this.repo.oncall(project, kind)).find((x) => x.id === id)
    if (!found) throw fail(404, `no ${kind} with this id`)
    return found
  }
}
