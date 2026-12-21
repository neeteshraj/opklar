import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { DAY, windowSchema } from '../../lib/http.ts'
import { Controller, Get, Post } from '../../../shared/di.ts'
import { DeploymentService } from './service.ts'

const window = windowSchema(DAY, 30 * DAY, 'at most 30 days at a time')
const listQuery = z.object({ service: z.string().max(256).optional() })
const reportBody = z.strictObject({
  service: z.string().trim().min(1).max(256),
  version: z.string().trim().min(1).max(128),
  at: z.iso.datetime({ offset: true }).optional(),
  environment: z.string().trim().max(64).default(''),
  commit_sha: z.string().trim().max(64).default(''),
  url: z.union([z.url({ protocol: /^https?$/ }).max(2048), z.literal('')]).default(''),
  description: z.string().trim().max(500).default(''),
})

/** Deploys: found from the versions services report, or told by CI, each judged on its first half hour. */
@Controller('/v1/deployments', DeploymentService)
export class DeploymentController extends BaseController<DeploymentService> {
  @Get()
  async list(req: FastifyRequest) {
    return { deployments: await this.service.list(req.project, this.parse(window, req.query), this.parse(listQuery, req.query).service) }
  }

  /** From CI, with a query key: the service and version deployed, and optionally the commit, link and environment. */
  @Post('', { scope: 'services:configure', status: 201 })
  report(req: FastifyRequest) {
    return this.service.report(req.project, this.parse(reportBody, req.body))
  }
}
