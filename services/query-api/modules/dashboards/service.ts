import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { DashboardRepository } from './repository.ts'
import type { DashboardSpec } from './schema.ts'

@Service(DashboardRepository)
export class DashboardService extends BaseService<DashboardRepository> {
  list(project: string) {
    return this.repo.list(project)
  }

  async get(project: string, id: string) {
    const d = await this.repo.find(project, id)
    if (!d) throw fail(404, 'no such dashboard')
    return d
  }

  /** A new dashboard; `id` only when one comes back from the history under the id it had. */
  create(project: string, spec: DashboardSpec, id: string = crypto.randomUUID()) {
    return this.repo.save(project, id, spec)
  }

  async update(project: string, id: string, spec: DashboardSpec) {
    await this.get(project, id)
    return this.repo.save(project, id, spec)
  }

  async remove(project: string, id: string) {
    const d = await this.get(project, id)
    await this.repo.save(project, id, d, true)
  }
}
