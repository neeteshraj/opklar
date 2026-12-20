import { Service } from '../../lib/core.ts'
import type { LogRepository } from './repository.ts'
import type { Filters, ListQuery } from './schema.ts'

export class LogService extends Service<LogRepository> {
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
