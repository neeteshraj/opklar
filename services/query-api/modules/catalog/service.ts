import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { CatalogRepository } from './repository.ts'

@Service(CatalogRepository)
export class CatalogService extends BaseService<CatalogRepository> {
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
