import type { FastifyRequest } from 'fastify'
import { Controller } from '../../lib/core.ts'
import { fail } from '../../lib/http.ts'
import { searchQuery, windowOf } from './schema.ts'
import type { TraceService } from './service.ts'

type ServiceRequest = FastifyRequest<{ Params: { service: string } }>

export class TraceController extends Controller<TraceService> {
  services = async (req: FastifyRequest) => ({ services: await this.service.services(req.project, this.parse(windowOf(24 * 30), req.query)) })

  serviceDetail = async (req: ServiceRequest) => this.service.service(req.project, req.params.service, this.parse(windowOf(24 * 30), req.query))

  dependencies = async (req: ServiceRequest) => this.service.dependencies(req.project, req.params.service, this.parse(windowOf(24 * 7), req.query))

  search = async (req: FastifyRequest) => {
    const q = this.parse(searchQuery, req.query)
    return this.service.search(req.project, q, this.parse(windowOf(24 * 15), { from: q.from, to: q.to }))
  }

  trace = async (req: FastifyRequest<{ Params: { trace: string } }>) => {
    if (!/^[0-9a-fA-F]{32}$/.test(req.params.trace)) throw fail(400, 'trace id must be 32 hex characters')
    return this.service.trace(req.project, req.params.trace)
  }

  serviceMap = async (req: FastifyRequest) => this.service.serviceMap(req.project, this.parse(windowOf(24), req.query))
}
