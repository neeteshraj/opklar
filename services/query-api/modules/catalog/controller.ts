import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { CatalogService } from './service.ts'

const name = z.string().min(1).max(128)
const limit = (max: number, fallback: number) => z.coerce.number().int().min(1).max(max).default(fallback)

@Controller('/v1', CatalogService)
export class CatalogController extends BaseController<CatalogService> {
  @Get('/whoami')
  whoami(req: FastifyRequest) {
    return { project_id: req.project }
  }

  @Get('/events')
  async events(req: FastifyRequest) {
    const q = this.parse(z.strictObject({ days: limit(90, 30) }), req.query)
    return { events: await this.service.eventNames(req.project, q.days) }
  }

  @Get('/events/properties')
  async properties(req: FastifyRequest) {
    const q = this.parse(z.strictObject({ event_name: name }), req.query)
    return { properties: await this.service.properties(req.project, q.event_name) }
  }

  @Get('/events/recent')
  async recent(req: FastifyRequest) {
    const q = this.parse(z.strictObject({ event_name: name.optional(), limit: limit(500, 100) }), req.query)
    return { events: await this.service.recent(req.project, q.event_name, q.limit) }
  }

  @Get('/dead-letters')
  async deadLetters(req: FastifyRequest) {
    const q = this.parse(z.strictObject({ limit: limit(500, 100) }), req.query)
    return { dead_letters: await this.service.deadLetters(req.project, q.limit) }
  }
}
