import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { DAY, windowSchema } from '../../lib/http.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { VitalsService } from './service.ts'

const query = z.object({ device: z.enum(['', 'mobile', 'tablet', 'desktop']).default(''), host: z.string().max(253).default('') })
// Vitals are product events, kept as long as events are; up to 90 days at a time.
const window = windowSchema(DAY, 90 * DAY, 'at most 90 days at a time')

/** Core Web Vitals from real visits, per metric and per page. */
@Controller('/v1/web-vitals', VitalsService)
export class VitalsController extends BaseController<VitalsService> {
  @Get()
  overview(req: FastifyRequest) {
    const q = this.parse(query, req.query)
    return this.service.overview(req.project, this.parse(window, req.query), q.device, q.host)
  }
}
