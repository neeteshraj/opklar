import type { FastifyPluginAsync } from 'fastify'
import type { EventStatsController } from './controller.ts'

export const eventStatsRoutes =
  (c: EventStatsController): FastifyPluginAsync =>
  async (api) => {
    api.get('/v1/events/stats', c.stats)
  }
