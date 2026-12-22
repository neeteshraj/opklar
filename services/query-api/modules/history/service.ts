import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { HistoryRepository } from './repository.ts'

const parse = (s: string) => (s ? (JSON.parse(s) as unknown) : null)

@Service(HistoryRepository)
export class HistoryService extends BaseService<HistoryRepository> {
  async list(project: string, f: { kind?: string; id?: string; before?: number; limit: number }) {
    const rows = await this.repo.changes(project, f)
    return {
      changes: rows.map((r) => ({ ...r, before: parse(r.before), after: parse(r.after) })),
      // The next page: changes before the last one here.
      next: rows.length === f.limit ? rows.at(-1)!.at : null,
    }
  }
}
