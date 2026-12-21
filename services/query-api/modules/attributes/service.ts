import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import type { Window } from '../../lib/http.ts'
import { AttributeRepository } from './repository.ts'

@Service(AttributeRepository)
export class AttributeService extends BaseService<AttributeRepository> {
  async values(project: string, key: string, w: Window, limit: number) {
    const rows = await this.repo.values(project, key, w, limit)
    return { key, values: rows.map((r) => ({ value: r.value, count: Number(r.n) })) }
  }
}
