import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Put } from '../../../shared/di.ts'
import { SecretService } from './service.ts'

const nameParams = z.object({ name: z.string().regex(/^[A-Za-z_]\w{0,40}$/, 'names are letters, digits and _, starting with a letter') })
const valueBody = z.strictObject({ value: z.string().min(1).max(8000) })

/** A project's secrets for checks: names listed, values written once and never read back. */
@Controller('/v1/secrets', SecretService)
export class SecretController extends BaseController<SecretService> {
  @Get()
  async list(req: FastifyRequest) {
    return { enabled: this.service.enabled, secrets: await this.service.list(req.project) }
  }

  @Put('/:name', { scope: 'alerts:write' })
  put(req: FastifyRequest) {
    return this.service.put(req.project, this.parse(nameParams, req.params).name, this.parse(valueBody, req.body).value, req.userEmail || 'an API key')
  }

  @Delete('/:name', { scope: 'alerts:write' })
  async remove(req: FastifyRequest) {
    await this.service.remove(req.project, this.parse(nameParams, req.params).name)
  }
}
