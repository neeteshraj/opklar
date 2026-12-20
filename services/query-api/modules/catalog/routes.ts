import type { FastifyPluginAsync } from 'fastify'
import type { CatalogController } from './controller.ts'

export const catalogRoutes =
  (c: CatalogController): FastifyPluginAsync =>
  async (api) => {
    api.get('/v1/whoami', c.whoami)
    api.get('/v1/events', c.events)
    api.get('/v1/events/properties', c.properties)
    api.get('/v1/events/recent', c.recent)
    api.get('/v1/dead-letters', c.deadLetters)
  }
