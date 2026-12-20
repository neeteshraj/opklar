import type { FastifyPluginAsync } from 'fastify'
import type { AnalysisController } from './controller.ts'

export const analysisRoutes =
  (c: AnalysisController): FastifyPluginAsync =>
  async (api) => {
    api.get('/v1/funnels', c.funnel)
    api.get('/v1/retention', c.retention)
  }
