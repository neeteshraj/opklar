import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { windowOf } from '../traces/schema.ts'
import { AttributeService } from './service.ts'

// An OpenTelemetry attribute key: service.name, deployment.environment.name, k8s.namespace.name, http.route...
const valuesQuery = z.object({
  key: z.string().regex(/^[A-Za-z0-9_.\-/]{1,128}$/, 'an attribute key such as deployment.environment.name'),
  limit: z.coerce.number().int().min(1).max(500).default(100),
})

@Controller('/v1/attributes', AttributeService)
export class AttributeController extends BaseController<AttributeService> {
  /** The commonest values of one attribute in the window, for pickers such as dashboard variables. */
  @Get('/values')
  values(req: FastifyRequest) {
    const q = this.parse(valuesQuery, req.query)
    return this.service.values(req.project, q.key, this.parse(windowOf(24 * 7), req.query), q.limit)
  }
}
