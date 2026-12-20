import { Service } from '../../lib/core.ts'
import type { CatalogRepository } from './repository.ts'

export class CatalogService extends Service<CatalogRepository> {
  eventNames(project: string, days: number) {
    return this.repo.eventNames(project, days)
  }

  properties(project: string, event: string) {
    return this.repo.properties(project, event)
  }

  recent(project: string, event: string | undefined, limit: number) {
    return this.repo.recent(project, event, limit)
  }

  deadLetters(project: string, limit: number) {
    return this.repo.deadLetters(project, limit)
  }
}
