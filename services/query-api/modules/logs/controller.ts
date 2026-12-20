import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { filters, listQuery, seriesQuery } from './schema.ts'
import { LogService } from './service.ts'

@Controller('/v1/logs', LogService)
export class LogController extends BaseController<LogService> {
  @Get()
  list(req: FastifyRequest) {
    return this.service.list(req.project, this.parse(listQuery, req.query))
  }

  @Get('/histogram')
  histogram(req: FastifyRequest) {
    return this.service.histogram(req.project, this.parse(filters, req.query))
  }

  @Get('/facets')
  facets(req: FastifyRequest) {
    return this.service.facets(req.project, this.parse(filters, req.query))
  }

  /** Similar lines grouped into patterns. */
  @Get('/patterns')
  patterns(req: FastifyRequest) {
    return this.service.patterns(req.project, this.parse(filters, req.query))
  }

  /** Log counts over time, for dashboard panels. */
  @Get('/series')
  series(req: FastifyRequest) {
    return this.service.series(req.project, this.parse(seriesQuery, req.query))
  }
}
