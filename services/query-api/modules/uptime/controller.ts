import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { hideChannels } from '../alerts/controller.ts'
import { checkSchema } from './schema.ts'
import { UptimeService } from './service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>

/**
 * Uptime checks: HTTP(S) probes this server runs on an interval, with availability, response time, TLS
 * certificate expiry, and notifications when a check goes down. Changing them is part of alerts:write.
 */
@Controller('/v1/uptime', UptimeService)
export class UptimeController extends BaseController<UptimeService> {
  @Get()
  async list(req: FastifyRequest) {
    const checks = await this.service.list(req.project)
    return { checks: (await req.can('alerts:write')) ? checks : checks.map(hideChannels) }
  }

  @Get('/:id')
  async get(req: ById) {
    const check = await this.service.get(req.project, req.params.id)
    return (await req.can('alerts:write')) ? check : hideChannels(check)
  }

  @Post('', { scope: 'alerts:write', status: 201 })
  create(req: FastifyRequest) {
    return this.service.create(req.project, this.parse(checkSchema, req.body))
  }

  // Probing an address the person chose is a change-level power: it reaches whatever this server can.
  @Post('/try', { scope: 'alerts:write' })
  tryOut(req: FastifyRequest) {
    return this.service.tryOut(this.parse(checkSchema, req.body))
  }

  @Put('/:id', { scope: 'alerts:write' })
  update(req: ById) {
    return this.service.update(req.project, req.params.id, this.parse(checkSchema, req.body))
  }

  @Delete('/:id', { scope: 'alerts:write' })
  async remove(req: ById) {
    await this.service.remove(req.project, req.params.id)
  }

  @Post('/:id/run', { scope: 'alerts:write' })
  run(req: ById) {
    return this.service.runNow(req.project, req.params.id)
  }
}
