import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { dropoffQuery, funnelQuery, retentionQuery } from './schema.ts'
import { AnalysisService } from './service.ts'

@Controller('/v1', AnalysisService)
export class AnalysisController extends BaseController<AnalysisService> {
  @Get('/funnels')
  funnel(req: FastifyRequest) {
    return this.service.funnel(req.project, this.parse(funnelQuery, req.query))
  }

  /** Why people stopped at a step: errors and slow requests of those who left, against those who went on. */
  @Get('/funnels/dropoff')
  dropoff(req: FastifyRequest) {
    return this.service.dropoff(req.project, this.parse(dropoffQuery, req.query))
  }

  @Get('/retention')
  retention(req: FastifyRequest) {
    return this.service.retention(req.project, this.parse(retentionQuery, req.query))
  }
}
