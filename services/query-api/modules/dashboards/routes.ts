import type { FastifyPluginAsync } from 'fastify'
import type { DashboardController } from './controller.ts'

export const dashboardRoutes =
  (c: DashboardController): FastifyPluginAsync =>
  async (api) => {
    api.get('/v1/dashboards', c.list)
    api.get('/v1/dashboards/:id', c.get)
    api.post('/v1/dashboards', c.create)
    api.put('/v1/dashboards/:id', c.update)
    api.delete('/v1/dashboards/:id', c.remove)
  }
