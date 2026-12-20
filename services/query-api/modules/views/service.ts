import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { ViewRepository } from './repository.ts'
import type { ViewSpec } from './schema.ts'

const MAX_PER_PAGE = 100

@Service(ViewRepository)
export class ViewService extends BaseService<ViewRepository> {
  async list(project: string, page: ViewSpec['page']) {
    return (await this.repo.list(project)).filter((v) => v.page === page).sort((a, b) => a.name.localeCompare(b.name))
  }

  async create(project: string, user: string, spec: ViewSpec) {
    if ((await this.list(project, spec.page)).length >= MAX_PER_PAGE) throw fail(400, `at most ${MAX_PER_PAGE} saved views per page`)
    const id = crypto.randomUUID()
    await this.repo.save(project, id, { ...spec, created_by: user })
    return { id, ...spec }
  }

  async remove(project: string, id: string) {
    const view = (await this.repo.list(project)).find((v) => v.id === id)
    if (!view) throw fail(404, 'no such view')
    const { id: _, updated_at: __, ...spec } = view
    await this.repo.save(project, id, spec, true)
  }
}
