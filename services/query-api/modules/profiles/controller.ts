import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { DAY, fail, HOUR, windowSchema } from '../../lib/http.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { profilesQuerySchema } from '../dashboards/schema.ts'
import { ProfileService } from './service.ts'

const seriesQuery = profilesQuerySchema.omit({ source: true }).extend({ step: z.coerce.number().int().min(60).max(86_400).optional() })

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
// The baseline to compare against, such as the half hour before a deploy.
const baseQuery = z.object({ base_from: z.iso.datetime({ offset: true }), base_to: z.iso.datetime({ offset: true }) }).refine((q) => Date.parse(q.base_from) < Date.parse(q.base_to), 'base_from must be before base_to')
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

  @Get('/diff')
  diff(req: FastifyRequest) {
    const q = this.parse(flameQuery, req.query)
    const b = this.parse(baseQuery, req.query)
    const base = { from: Date.parse(b.base_from), to: Date.parse(b.base_to) }
    if (base.to - base.from > 15 * DAY) throw fail(400, 'base: at most 15 days')
    return this.service.diff(req.project, base, this.parse(window, req.query), q.service, q.type)
  }

  /** One function's share over time, for dashboard panels: the same query alert rules use. */
  @Get('/series')
  series(req: FastifyRequest) {
    const { step, ...q } = this.parse(seriesQuery, req.query)
    return this.service.series(req.project, { source: 'profiles', ...q }, this.parse(window, req.query), step)
  }

  @Get('/trace/:trace')
  async trace(req: FastifyRequest) {
    return { profiles: await this.service.byTrace(req.project, this.parse(traceParams, req.params).trace) }
  }
}
