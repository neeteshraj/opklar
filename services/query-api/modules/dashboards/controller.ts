import type { FastifyReply, FastifyRequest } from 'fastify'
import { Controller } from '../../lib/core.ts'
import { dashboardSchema } from './schema.ts'
import type { DashboardService } from './service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>

export class DashboardController extends Controller<DashboardService> {
  list = async (req: FastifyRequest) => ({ dashboards: await this.service.list(req.project) })

  get = async (req: ById) => this.service.get(req.project, req.params.id)

  create = async (req: FastifyRequest, reply: FastifyReply) => {
    const created = await this.service.create(req.project, this.parse(dashboardSchema, req.body))
    return reply.code(201).send(created)
  }

  update = async (req: ById) => this.service.update(req.project, req.params.id, this.parse(dashboardSchema, req.body))

  remove = async (req: ById, reply: FastifyReply) => {
    await this.service.remove(req.project, req.params.id)
    return reply.code(204).send()
  }
}
