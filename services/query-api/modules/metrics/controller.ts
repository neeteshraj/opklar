import type { FastifyRequest } from 'fastify'
import { Controller } from '../../lib/core.ts'
import { metricQuery, metricWindow } from './schema.ts'
import type { MetricService } from './service.ts'

type MetricRequest = FastifyRequest<{ Params: { metric: string } }>

export class MetricController extends Controller<MetricService> {
  catalog = async (req: FastifyRequest) => ({ metrics: await this.service.catalog(req.project) })

  attributes = async (req: MetricRequest) => this.service.attributes(req.project, req.params.metric, this.parse(metricWindow, req.query))

  query = async (req: MetricRequest) =>
    this.service.query(req.project, req.params.metric, this.parse(metricQuery, req.query), this.parse(metricWindow, req.query))
}
