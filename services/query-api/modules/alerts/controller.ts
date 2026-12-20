import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { ruleSchema, silenceSchema } from './schema.ts'
import { AlertService } from './service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>
const eventsQuery = z.object({ limit: z.coerce.number().int().catch(100).transform((n) => Math.min(500, Math.max(1, n || 100))) })

@Controller('/v1/alerts', AlertService)
export class AlertController extends BaseController<AlertService> {
  @Get()
  async list(req: FastifyRequest) {
    return { email: this.service.email, rules: await this.service.list(req.project) }
  }

  @Get('/events')
  async events(req: FastifyRequest) {
    return { events: await this.service.events(req.project, this.parse(eventsQuery, req.query).limit) }
  }

  @Get('/:id')
  get(req: ById) {
    return this.service.get(req.project, req.params.id)
  }

  @Post('', { status: 201 })
  create(req: FastifyRequest) {
    return this.service.create(req.project, this.parse(ruleSchema, req.body))
  }

  /** What an unsaved rule would say now, for the editor. */
  @Post('/preview')
  preview(req: FastifyRequest) {
    return this.service.preview(req.project, this.parse(ruleSchema, req.body))
  }

  @Put('/:id')
  update(req: ById) {
    return this.service.update(req.project, req.params.id, this.parse(ruleSchema, req.body))
  }

  @Delete('/:id')
  remove(req: ById) {
    return this.service.remove(req.project, req.params.id)
  }

  @Put('/:id/silence')
  silence(req: ById) {
    return this.service.silence(req.project, req.params.id, this.parse(silenceSchema, req.body).minutes)
  }

  @Delete('/:id/silence')
  async unsilence(req: ById) {
    await this.service.silence(req.project, req.params.id, null)
  }

  @Post('/:id/test')
  test(req: ById) {
    return this.service.test(req.project, req.params.id)
  }
}
