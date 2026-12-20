import type { FastifyRequest } from 'fastify'
import { Controller } from '../../lib/core.ts'
import type { LogService } from './service.ts'
import { filters, listQuery } from './schema.ts'

export class LogController extends Controller<LogService> {
  list = async (req: FastifyRequest) => this.service.list(req.project, this.parse(listQuery, req.query))
  histogram = async (req: FastifyRequest) => this.service.histogram(req.project, this.parse(filters, req.query))
  facets = async (req: FastifyRequest) => this.service.facets(req.project, this.parse(filters, req.query))
}
