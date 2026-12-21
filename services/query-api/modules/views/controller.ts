import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post } from '../../../shared/di.ts'
import { listQuery, viewSchema } from './schema.ts'
import { ViewService } from './service.ts'

@Controller('/v1/views', ViewService)
export class ViewController extends BaseController<ViewService> {
  @Get()
  async list(req: FastifyRequest) {
    return { views: await this.service.list(req.project, this.parse(listQuery, req.query).page) }
  }

  @Post('', { scope: 'views:write', status: 201 })
  create(req: FastifyRequest) {
    return this.service.create(req.project, req.user ?? 'api key', this.parse(viewSchema, req.body))
  }

  @Delete('/:id', { scope: 'views:write' })
  remove(req: FastifyRequest<{ Params: { id: string } }>) {
    return this.service.remove(req.project, req.params.id)
  }
}
