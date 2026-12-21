import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get, Put } from '../../../shared/di.ts'
import { ServerService } from './service.ts'

const days = z.number().int().min(1).max(3650)
const retentionBody = z
  .strictObject({
    retention: z.strictObject({ traces: days, logs: days, exceptions: days, metrics: days, events: days.nullable() }),
    cold_after: days.nullable(),
  })
  .refine((b) => b.cold_after === null || b.cold_after < Math.min(b.retention.traces, b.retention.logs, b.retention.exceptions, b.retention.metrics), {
    path: ['cold_after'],
    message: 'must be shorter than every retention, or data is deleted before it moves',
  })

const securityBody = z.strictObject({
  audit_reads: z.boolean(),
  // At least 15 minutes: a browser's last use is noted to the nearest five.
  idle_minutes: z.number().int().min(15).max(1440).nullable(),
  // At most a week, the longest a sign-in cookie lives.
  session_hours: z.number().int().min(1).max(168),
  require_2fa: z.boolean(),
})

/** Server-wide settings: how long each kind of data is kept, and when it moves to object storage. */
@Controller('/v1/server', ServerService)
export class ServerController extends BaseController<ServerService> {
  @Get('/retention')
  retention(req: FastifyRequest) {
    return this.service.view(req.user || undefined)
  }

  // The owner check is in the service: a project role cannot grant a change to every project's data.
  @Put('/retention', { scope: false })
  update(req: FastifyRequest) {
    return this.service.update(req.user || undefined, this.parse(retentionBody, req.body))
  }

  @Get('/security')
  security(req: FastifyRequest) {
    return this.service.viewSecurity(req.user || undefined)
  }

  @Put('/security', { scope: false })
  updateSecurity(req: FastifyRequest) {
    return this.service.updateSecurity(req.user || undefined, this.parse(securityBody, req.body))
  }
}
