import type { FastifyPluginAsync } from 'fastify'
import type { LogController } from './controller.ts'

export const logRoutes =
  (c: LogController): FastifyPluginAsync =>
  async (api) => {
    api.get('/v1/logs', c.list)
    api.get('/v1/logs/histogram', c.histogram)
    api.get('/v1/logs/facets', c.facets)
  }
