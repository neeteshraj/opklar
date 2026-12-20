import type { FastifyPluginAsync } from 'fastify'
import type { ExceptionController } from './controller.ts'

export const exceptionRoutes =
  (c: ExceptionController): FastifyPluginAsync =>
  async (api) => {
    api.get('/v1/exceptions', c.list)
    api.get('/v1/exceptions/:fingerprint', c.get)
    api.put('/v1/exceptions/:fingerprint/status', c.setStatus)
  }
