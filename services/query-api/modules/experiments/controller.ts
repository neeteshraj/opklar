import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get } from '../../../shared/di.ts'
import { z } from 'zod'
import { ExperimentService } from './service.ts'

const name = z.string().min(1).max(128)
const resultsQuery = z.strictObject({
  metric: name,
  control: name.optional(),
  // "control:50,variant_b:50"; weights are relative. Defaults to an equal split of the variants seen.
  split: z
    .string()
    .regex(/^[^:,]+:\d+(\.\d+)?(,[^:,]+:\d+(\.\d+)?)+$/, 'must look like control:50,variant_b:50')
    .transform((s) => new Map(s.split(',').map((part) => part.split(':') as [string, string]).map(([v, w]) => [v, Number(w)])))
    .refine((m) => [...m.values()].every((w) => w > 0), 'weights must be positive')
    .optional(),
})

@Controller('/v1/experiments', ExperimentService)
export class ExperimentController extends BaseController<ExperimentService> {
  @Get()
  async list(req: FastifyRequest) {
    return { experiments: await this.service.list(req.project) }
  }

  @Get('/:id/results')
  results(req: FastifyRequest<{ Params: { id: string } }>) {
    return this.service.results(req.project, req.params.id, this.parse(resultsQuery, req.query))
  }
}
