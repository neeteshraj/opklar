import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { Controller, Get, Post } from '../../../shared/di.ts'
import { ConfigurationService } from './service.ts'

/**
 * A project's whole setup as one JSON file. For people who can change alerts and dashboards: the file carries
 * channels and steps as they are saved (secrets stay out of it, kept apart under Settings).
 */
@Controller('/v1/configuration', ConfigurationService)
export class ConfigurationController extends BaseController<ConfigurationService> {
  @Get('/export', { scope: 'alerts:write' })
  async export(req: FastifyRequest) {
    await this.mayChangeAll(req)
    return this.service.export(req.project)
  }

  @Post('/import', { scope: 'alerts:write', bodyLimit: 8 * 1024 * 1024 })
  async import(req: FastifyRequest<{ Querystring: { dry_run?: string } }>) {
    await this.mayChangeAll(req)
    return this.service.import(req.project, req.body, req.query.dry_run === 'true')
  }

  /** Dashboards and SLOs have permissions of their own: the whole setup needs all three. */
  private async mayChangeAll(req: FastifyRequest) {
    for (const scope of ['dashboards:write', 'slos:write'] as const) if (!(await req.can(scope))) throw fail(403, `the whole setup needs ${scope} as well`)
  }
}
