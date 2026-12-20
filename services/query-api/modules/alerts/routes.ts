import type { FastifyPluginAsync } from 'fastify'
import type { AlertController } from './controller.ts'

export const alertRoutes =
  (c: AlertController): FastifyPluginAsync =>
  async (api) => {
    api.get('/v1/alerts', c.list)
    api.get('/v1/alerts/events', c.events)
    api.post('/v1/alerts', c.create)
    api.post('/v1/alerts/preview', c.preview)
    api.get('/v1/alerts/:id', c.get)
    api.put('/v1/alerts/:id', c.update)
    api.delete('/v1/alerts/:id', c.remove)
    api.post('/v1/alerts/:id/test', c.test)
  }
