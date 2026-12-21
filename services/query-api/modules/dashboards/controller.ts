import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { dashboardSchema } from './schema.ts'
import { DashboardService } from './service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>

@Controller('/v1/dashboards', DashboardService)
export class DashboardController extends BaseController<DashboardService> {
  @Get()
  async list(req: FastifyRequest) {
    return { dashboards: await this.service.list(req.project) }
  }

  @Get('/:id')
  get(req: ById) {
    return this.service.get(req.project, req.params.id)
  }

  @Post('', { scope: 'dashboards:write', status: 201 })
  create(req: FastifyRequest) {
    return this.service.create(req.project, this.parse(dashboardSchema, req.body))
  }

  @Put('/:id', { scope: 'dashboards:write' })
  update(req: ById) {
    return this.service.update(req.project, req.params.id, this.parse(dashboardSchema, req.body))
  }

  @Delete('/:id', { scope: 'dashboards:write' })
  remove(req: ById) {
    return this.service.remove(req.project, req.params.id)
  }
}
