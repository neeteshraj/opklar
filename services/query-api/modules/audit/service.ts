import { BaseService } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { Service } from '../../../shared/di.ts'
import { ServerService } from '../server/service.ts'
import { type AuditFilter, AuditRepository } from './repository.ts'

@Service(AuditRepository, ServerService)
export class AuditService extends BaseService<AuditRepository> {
  private readonly server: ServerService

  constructor(repo: AuditRepository, server: ServerService) {
    super(repo)
    this.server = server
  }

  /** A project's trail, for people whose role grants audit:read. Never for an API key: keys are what it watches. */
  async project(userId: string | undefined, filter: AuditFilter) {
    if (!userId) throw fail(403, 'the audit trail is read by signing in, not with an API key')
    return { entries: await this.repo.list(filter) }
  }

  /** What belongs to no project, sign-ins and server settings: the server owner's to read. */
  async serverWide(userId: string | undefined, filter: Omit<AuditFilter, 'project'>) {
    if (!(await this.server.isOwner(userId))) throw fail(403, "only this server's owner (its first account) can read server-wide entries")
    return { entries: await this.repo.list({ ...filter, project: '' }) }
  }
}
