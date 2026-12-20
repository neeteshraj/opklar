import type { FastifyRequest } from 'fastify'
import { Controller } from '../../lib/core.ts'
import { funnelQuery, retentionQuery } from './schema.ts'
import type { AnalysisService } from './service.ts'

export class AnalysisController extends Controller<AnalysisService> {
  funnel = async (req: FastifyRequest) => this.service.funnel(req.project, this.parse(funnelQuery, req.query))
  retention = async (req: FastifyRequest) => this.service.retention(req.project, this.parse(retentionQuery, req.query))
}
