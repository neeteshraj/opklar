import type { FastifyRequest } from 'fastify'
import { Controller } from '../../lib/core.ts'
import { z } from 'zod'
import type { CatalogService } from './service.ts'

const name = z.string().min(1).max(128)
const limit = (max: number, fallback: number) => z.coerce.number().int().min(1).max(max).default(fallback)

export class CatalogController extends Controller<CatalogService> {
  whoami = async (req: FastifyRequest) => ({ project_id: req.project })

  events = async (req: FastifyRequest) => {
    const q = this.parse(z.strictObject({ days: limit(90, 30) }), req.query)
    return { events: await this.service.eventNames(req.project, q.days) }
  }

  properties = async (req: FastifyRequest) => {
    const q = this.parse(z.strictObject({ event_name: name }), req.query)
    return { properties: await this.service.properties(req.project, q.event_name) }
  }

  recent = async (req: FastifyRequest) => {
    const q = this.parse(z.strictObject({ event_name: name.optional(), limit: limit(500, 100) }), req.query)
    return { events: await this.service.recent(req.project, q.event_name, q.limit) }
  }

  deadLetters = async (req: FastifyRequest) => {
    const q = this.parse(z.strictObject({ limit: limit(500, 100) }), req.query)
    return { dead_letters: await this.service.deadLetters(req.project, q.limit) }
  }
}
