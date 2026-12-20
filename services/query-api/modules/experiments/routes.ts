import type { FastifyPluginAsync } from 'fastify'
import type { ExperimentController } from './controller.ts'

export const experimentRoutes =
  (c: ExperimentController): FastifyPluginAsync =>
  async (api) => {
    api.get('/v1/experiments', c.list)
    api.get('/v1/experiments/:id/results', c.results)
  }
