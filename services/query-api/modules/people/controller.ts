import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { DAY, windowSchema } from '../../lib/http.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { PeopleService } from './service.ts'

const window = windowSchema(DAY, 30 * DAY, 'the window may be at most 30 days')
const listQuery = z.object({ q: z.string().max(256).default('') })
const id = z.string().min(1).max(256)

/** People: who used the product, and one person's events, requests, logs and errors in one timeline. */
@Controller('/v1/people', PeopleService)
export class PeopleController extends BaseController<PeopleService> {
  @Get()
  async list(req: FastifyRequest) {
    const { q } = this.parse(listQuery, req.query)
    return { people: await this.service.list(req.project, this.parse(window, req.query), q) }
  }

  @Get('/:id')
  timeline(req: FastifyRequest<{ Params: { id: string } }>) {
    return this.service.timeline(req.project, this.parse(id, req.params.id), this.parse(window, req.query))
  }
}
