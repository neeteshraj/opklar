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
}
