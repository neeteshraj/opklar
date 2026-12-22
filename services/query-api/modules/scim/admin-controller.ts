import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get, Put } from '../../../shared/di.ts'
import { ScimService } from './service.ts'

const grant = z.strictObject({ project: z.string().min(1).max(64), role: z.string().regex(/^[a-z0-9_]{1,40}$/, 'not a role') })
const mappingsBody = z.strictObject({ mappings: z.record(z.string().trim().min(1).max(256), z.array(grant).max(20)).refine((m) => Object.keys(m).length <= 200, 'at most 200 groups') })

/** Provisioning in Settings: SCIM's state, the groups the provider pushed, and which project roles they grant. */
@Controller('/v1/server/provisioning', ScimService)
export class ProvisioningController extends BaseController<ScimService> {
  @Get()
  view(req: FastifyRequest) {
    return this.service.view(req.user || undefined)
  }

  // The owner check is in the service: like retention and security, this reaches every project.
  @Put('/mappings', { scope: false })
  save(req: FastifyRequest) {
    return this.service.saveMappings(req.user || undefined, this.parse(mappingsBody, req.body).mappings)
  }
}
