import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { windowOf } from '../traces/schema.ts'
import { ExternalService } from './service.ts'

/** The APIs and other systems the project's services call. */
@Controller('/v1/external', ExternalService)
export class ExternalController extends BaseController<ExternalService> {
  @Get()
  hosts(req: FastifyRequest) {
    return this.service.hosts(req.project, this.parse(windowOf(24 * 7), req.query))
  }

  /** A database or cache the services call, by its name on the service map. */
  @Get('/datastores/:target')
  datastore(req: FastifyRequest<{ Params: { target: string } }>) {
    return this.service.datastore(req.project, req.params.target, this.parse(windowOf(24 * 7), req.query))
  }

  @Get('/:target')
  host(req: FastifyRequest<{ Params: { target: string } }>) {
    return this.service.host(req.project, req.params.target, this.parse(windowOf(24 * 7), req.query))
  }
}
