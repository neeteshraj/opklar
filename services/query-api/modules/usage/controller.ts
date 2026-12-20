import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { UsageService } from './service.ts'

const usageQuery = z.object({ days: z.coerce.number().int().min(1).max(30).default(14) })

@Controller('/v1/usage', UsageService)
export class UsageController extends BaseController<UsageService> {
  /** Spans, logs, metric points and events received per day, and the services sending the most. */
  @Get()
  usage(req: FastifyRequest) {
    return this.service.usage(req.project, this.parse(usageQuery, req.query).days)
  }
}
