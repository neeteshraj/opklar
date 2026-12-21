import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { DAY, HOUR, windowSchema } from '../../lib/http.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { ProfileService } from './service.ts'

const window = windowSchema(HOUR, 15 * DAY, 'at most 15 days at a time: profiles are kept 15 days')
const flameQuery = z.object({
  service: z.string().min(1).max(256),
  type: z.string().min(1).max(64),
  // Only what ran under these spans (comma separated), such as a trace's.
  spans: z
    .string()
    .max(100 * 17)
    .optional()
    .transform((s) => (s ? s.split(',').filter(Boolean) : [])),
})
const traceParams = z.object({ trace: z.string().regex(/^[0-9a-f]{32}$/, 'not a trace id') })

/** Continuous profiles from Pyroscope SDKs: what was profiled, flame graphs, and the profile of one trace. */
@Controller('/v1/profiles', ProfileService)
export class ProfileController extends BaseController<ProfileService> {
  @Get('/types')
  async types(req: FastifyRequest) {
    return { services: await this.service.types(req.project, this.parse(window, req.query)) }
  }

  @Get('/flame')
  flame(req: FastifyRequest) {
    const q = this.parse(flameQuery, req.query)
    return this.service.flame(req.project, this.parse(window, req.query), q.service, q.type, q.spans)
  }

  @Get('/trace/:trace')
  async trace(req: FastifyRequest) {
    return { profiles: await this.service.byTrace(req.project, this.parse(traceParams, req.params).trace) }
  }
}
