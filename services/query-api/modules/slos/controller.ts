import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { LATENCY_THRESHOLDS_MS, sloSchema } from './schema.ts'
import { SloService } from './service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>

@Controller('/v1/slos', SloService)
export class SloController extends BaseController<SloService> {
  @Get()
  async list(req: FastifyRequest) {
    return { latency_thresholds_ms: LATENCY_THRESHOLDS_MS, slos: await this.service.list(req.project) }
  }

  @Get('/:id')
  get(req: ById) {
    return this.service.get(req.project, req.params.id)
  }

  @Post('', { scope: 'slos:write', status: 201 })
  create(req: FastifyRequest) {
    return this.service.create(req.project, this.parse(sloSchema, req.body))
  }

  @Put('/:id', { scope: 'slos:write' })
  update(req: ById) {
    return this.service.update(req.project, req.params.id, this.parse(sloSchema, req.body))
  }

  @Delete('/:id', { scope: 'slos:write' })
  remove(req: ById) {
    return this.service.remove(req.project, req.params.id)
  }
}
