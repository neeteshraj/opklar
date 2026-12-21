import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { windowOf } from '../traces/schema.ts'
import { LlmService } from './service.ts'

@Controller('/v1/llm', LlmService)
export class LlmController extends BaseController<LlmService> {
  /** Language-model calls: tokens, latency, errors and reported cost, per model and service, and the latest calls. */
  @Get()
  overview(req: FastifyRequest) {
    return this.service.overview(req.project, this.parse(windowOf(24 * 7), req.query))
  }
}
