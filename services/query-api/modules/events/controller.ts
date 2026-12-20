import type { FastifyRequest } from 'fastify'
import { Controller } from '../../lib/core.ts'
import { statsQuery } from './schema.ts'
import type { EventStatsService } from './service.ts'

export class EventStatsController extends Controller<EventStatsService> {
  stats = async (req: FastifyRequest) => this.service.stats(req.project, this.parse(statsQuery, req.query))
}
