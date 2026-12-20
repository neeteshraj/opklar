import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { statsQuery } from './schema.ts'
import { EventStatsService } from './service.ts'

@Controller('/v1/events', EventStatsService)
export class EventStatsController extends BaseController<EventStatsService> {
  @Get('/stats')
  stats(req: FastifyRequest) {
    return this.service.stats(req.project, this.parse(statsQuery, req.query))
  }
}
