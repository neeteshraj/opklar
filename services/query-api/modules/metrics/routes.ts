import type { FastifyPluginAsync } from 'fastify'
import type { MetricController } from './controller.ts'

export const metricRoutes =
  (c: MetricController): FastifyPluginAsync =>
  async (api) => {
    api.get('/v1/metrics', c.catalog)
    api.get('/v1/metrics/:metric/attributes', c.attributes)
    api.get('/v1/metrics/:metric/query', c.query)
  }
