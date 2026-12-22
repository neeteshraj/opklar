import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { DAY, repeated, windowSchema } from '../../lib/http.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { replaysFields, WHOLE_VISITS, wholeVisits } from '../dashboards/schema.ts'
import { fingerprint } from '../exceptions/schema.ts'
import { ReplayService } from './service.ts'

const window = windowSchema(DAY, 30 * DAY, 'replays are kept for 30 days')
const seriesQuery = replaysFields
  .omit({ source: true })
  .extend({ service: repeated(z.string().max(256)).optional(), step: z.coerce.number().int().min(60).max(86_400).optional() })
  .refine(wholeVisits, WHOLE_VISITS)
const flag = z.enum(['true', 'false']).default('false').transform((v) => v === 'true')
const listQuery = z.object({ person: z.string().max(256).default(''), errors: flag, frustrated: flag })
const sessionId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'not a session id')
const traceId = z.string().regex(/^[0-9a-f]{32}$/, 'not a trace id')

/** Session replays: what people saw in the browser, and the requests it made, linked to their traces. */
@Controller('/v1/replays', ReplayService)
export class ReplayController extends BaseController<ReplayService> {
  @Get()
  async list(req: FastifyRequest) {
    const q = this.parse(listQuery, req.query)
    return { sessions: await this.service.sessions(req.project, this.parse(window, req.query), q) }
  }

  /** The share of visits and people without an error in the page, per release. */
  @Get('/releases')
  async releases(req: FastifyRequest) {
    return { releases: await this.service.releases(req.project, this.parse(window, req.query)) }
  }

  /** Elements people rage-click or click in vain, most often first. */
  @Get('/frustration')
  async frustration(req: FastifyRequest) {
    return { elements: await this.service.frustration(req.project, this.parse(window, req.query)) }
  }

  /** Rage and dead clicks, or the share of visits free of errors, as a series for dashboard panels: the same query alert rules use. */
  @Get('/series')
  series(req: FastifyRequest) {
    const { step, ...q } = this.parse(seriesQuery, req.query)
    return this.service.series(req.project, { source: 'replays', ...q }, this.parse(window, req.query), step)
  }

  @Get('/by-trace/:trace')
  async byTrace(req: FastifyRequest<{ Params: { trace: string } }>) {
    return { replay: await this.service.byTrace(req.project, this.parse(traceId, req.params.trace)) }
  }

  /** Sessions whose requests ran into an exception group. */
  @Get('/by-exception/:fingerprint')
  byException(req: FastifyRequest<{ Params: { fingerprint: string } }>) {
    return this.service.touched(req.project, { kind: 'exceptions', fingerprint: this.parse(fingerprint, req.params.fingerprint) }, this.parse(window, req.query))
  }

  @Get('/:id')
  session(req: FastifyRequest<{ Params: { id: string } }>) {
    return this.service.session(req.project, this.parse(sessionId, req.params.id))
  }
}
