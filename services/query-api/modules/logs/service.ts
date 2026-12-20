import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { LogRepository } from './repository.ts'
import type { Filters, ListQuery } from './schema.ts'

@Service(LogRepository)
export class LogService extends BaseService<LogRepository> {
  list(project: string, q: ListQuery) {
    return this.repo.list(project, q)
  }

  histogram(project: string, f: Filters) {
    return this.repo.histogram(project, f)
  }

  facets(project: string, f: Filters) {
    return this.repo.facets(project, f)
  }
}
