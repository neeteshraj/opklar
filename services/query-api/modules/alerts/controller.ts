import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Controller } from '../../lib/core.ts'
import { ruleSchema } from './schema.ts'
import type { AlertService } from './service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>
const eventsQuery = z.object({ limit: z.coerce.number().int().catch(100).transform((n) => Math.min(500, Math.max(1, n || 100))) })

export class AlertController extends Controller<AlertService> {
  list = async (req: FastifyRequest) => ({ email: this.service.email, rules: await this.service.list(req.project) })

  events = async (req: FastifyRequest) => ({ events: await this.service.events(req.project, this.parse(eventsQuery, req.query).limit) })

  get = async (req: ById) => this.service.get(req.project, req.params.id)

  create = async (req: FastifyRequest, reply: FastifyReply) => {
    const created = await this.service.create(req.project, this.parse(ruleSchema, req.body))
    return reply.code(201).send(created)
  }

  update = async (req: ById) => this.service.update(req.project, req.params.id, this.parse(ruleSchema, req.body))

  remove = async (req: ById, reply: FastifyReply) => {
    await this.service.remove(req.project, req.params.id)
    return reply.code(204).send()
  }

  preview = async (req: FastifyRequest) => this.service.preview(req.project, this.parse(ruleSchema, req.body))

  test = async (req: ById) => this.service.test(req.project, req.params.id)
}
