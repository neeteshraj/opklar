import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { DAY, windowSchema } from '../../lib/http.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { AuditService } from './service.ts'

const query = windowSchema(7 * DAY, 400 * DAY, 'the audit trail is kept for 400 days').and(
  z.object({
    actor: z.string().max(254).optional(),
    outcome: z.enum(['ok', 'denied', 'failed']).optional(),
    action: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(10_000).default(500),
  }),
)

/** The audit trail: who changed what, signed in, or was refused, newest first. Read-only; there is no delete. */
@Controller('/v1/audit', AuditService)
export class AuditController extends BaseController<AuditService> {
  @Get('/', { scope: 'audit:read' })
  project(req: FastifyRequest) {
    return this.service.project(req.user || undefined, { ...this.parse(query, req.query), project: req.project })
  }

  @Get('/server')
  server(req: FastifyRequest) {
    return this.service.serverWide(req.user || undefined, this.parse(query, req.query))
  }
}
