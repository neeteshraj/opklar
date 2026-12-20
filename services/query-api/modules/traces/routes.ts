import type { FastifyPluginAsync } from 'fastify'
import type { TraceController } from './controller.ts'

export const traceRoutes =
  (c: TraceController): FastifyPluginAsync =>
  async (api) => {
    api.get('/v1/services', c.services)
    api.get('/v1/services/:service', c.serviceDetail)
    api.get('/v1/services/:service/dependencies', c.dependencies)
    api.get('/v1/traces', c.search)
    api.get('/v1/traces/:trace', c.trace)
    api.get('/v1/service-map', c.serviceMap)
  }
