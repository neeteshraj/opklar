import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { metricQuery, metricWindow } from './schema.ts'
import { MetricService } from './service.ts'

type MetricRequest = FastifyRequest<{ Params: { metric: string } }>

@Controller('/v1/metrics', MetricService)
export class MetricController extends BaseController<MetricService> {
  @Get()
  async catalog(req: FastifyRequest) {
    return { metrics: await this.service.catalog(req.project) }
  }

  @Get('/:metric/attributes')
  attributes(req: MetricRequest) {
    return this.service.attributes(req.project, req.params.metric, this.parse(metricWindow, req.query))
  }

  @Get('/:metric/query')
  query(req: MetricRequest) {
    return this.service.query(req.project, req.params.metric, this.parse(metricQuery, req.query), this.parse(metricWindow, req.query))
  }
}
