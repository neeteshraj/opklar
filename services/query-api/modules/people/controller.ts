import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { DAY, windowSchema } from '../../lib/http.ts'
import { Controller, Delete, Get } from '../../../shared/di.ts'
import { PeopleService } from './service.ts'

const window = windowSchema(DAY, 30 * DAY, 'the window may be at most 30 days')
const listQuery = z.object({ q: z.string().max(256).default('') })
const id = z.string().min(1).max(256)
const impactQuery = z.object({
  service: z.union([z.string().max(256), z.array(z.string().max(256)).max(20)]).optional().transform((s) => (s === undefined ? [] : [s].flat())),
  fingerprint: z.string().regex(/^[0-9a-f]{16}$/).optional(),
})

/** People: who used the product, and one person's events, requests, logs and errors in one timeline. */
@Controller('/v1/people', PeopleService)
export class PeopleController extends BaseController<PeopleService> {
  @Get()
  async list(req: FastifyRequest) {
    const { q } = this.parse(listQuery, req.query)
    return { people: await this.service.list(req.project, this.parse(window, req.query), q) }
  }

  /** Who an incident touched: by failed requests (of the named services), or by an exception group. */
  @Get('/impact')
  impact(req: FastifyRequest) {
    const q = this.parse(impactQuery, req.query)
    return this.service.impact(req.project, this.parse(window, req.query), q.service, q.fingerprint ?? null)
  }

  @Get('/:id')
  timeline(req: FastifyRequest<{ Params: { id: string } }>) {
    return this.service.timeline(req.project, this.parse(id, req.params.id), this.parse(window, req.query))
  }

  /** Erases a person (a right-to-erasure request): admins, or a role given people:erase. */
  @Delete('/:id', { scope: 'people:erase', status: 200 })
  erase(req: FastifyRequest<{ Params: { id: string } }>) {
    return this.service.erase(req.project, this.parse(id, req.params.id))
  }
}
