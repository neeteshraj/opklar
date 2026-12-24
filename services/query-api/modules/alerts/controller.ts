import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { type Channel, ruleSchema, silenceSchema } from './schema.ts'
import { windowSchema } from './windows.ts'
import { withoutSecrets } from './destinations.ts'
import { AlertService } from './service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>
const eventsQuery = z.object({ limit: z.coerce.number().int().catch(100).transform((n) => Math.min(500, Math.max(1, n || 100))) })

/** A rule to replay over the last days (at most 30: past that, rollups are coarse). */
const backtestBody = z.strictObject({ rule: ruleSchema, days: z.number().int().min(1).max(30).default(14) })

@Controller('/v1/alerts', AlertService)
export class AlertController extends BaseController<AlertService> {
  @Get()
  async list(req: FastifyRequest) {
    const rules = await this.service.list(req.project)
    return { email: this.service.email, rules: (await req.can('alerts:write')) ? rules : rules.map(hideChannels) }
  }

  /** Every rule as JSON: for people who can change rules, as it carries their channels. */
  @Get('/export', { scope: 'alerts:write' })
  exportAll(req: FastifyRequest) {
    return this.service.exportAll(req.project)
  }

  /** Rules from an export: created, or updated when one has the same name; all or none. */
  @Post('/import', { scope: 'alerts:write', bodyLimit: 4 * 1024 * 1024 })
  importAll(req: FastifyRequest) {
    return this.service.importAll(req.project, req.body)
  }

  /** Planned quiet: windows set ahead of time, for chosen services or every rule. */
  @Get('/windows')
  async windows(req: FastifyRequest) {
    return { windows: await this.service.windows(req.project) }
  }

  @Post('/windows', { scope: 'alerts:write', status: 201 })
  addWindow(req: FastifyRequest) {
    return this.service.addWindow(req.project, this.parse(windowSchema, req.body), req.userEmail || 'an API key')
  }

  /** Ends it now, or cancels it before it starts. */
  @Delete('/windows/:id', { scope: 'alerts:write', status: 204 })
  async endWindow(req: ById) {
    await this.service.endWindow(req.project, req.params.id)
  }

  @Get('/events')
  async events(req: FastifyRequest) {
    return { events: await this.service.events(req.project, this.parse(eventsQuery, req.query).limit) }
  }

  @Get('/:id')
  async get(req: ById) {
    const rule = await this.service.get(req.project, req.params.id)
    return (await req.can('alerts:write')) ? rule : hideChannels(rule)
  }

  @Post('', { scope: 'alerts:write', status: 201 })
  create(req: FastifyRequest) {
    return this.service.create(req.project, this.parse(ruleSchema, req.body))
  }

  /** What an unsaved rule would say now, for the editor. */
  // A dry run that changes nothing: open to anyone who can read.
  @Post('/preview', { reads: true })
  preview(req: FastifyRequest) {
    return this.service.preview(req.project, this.parse(ruleSchema, req.body))
  }

  /** How often a rule, saved or not, would have fired over the last days: also a dry run. */
  @Post('/backtest', { reads: true })
  backtest(req: FastifyRequest) {
    const body = this.parse(backtestBody, req.body)
    return this.service.backtest(req.project, body.rule, body.days)
  }

  @Put('/:id', { scope: 'alerts:write' })
  update(req: ById) {
    return this.service.update(req.project, req.params.id, this.parse(ruleSchema, req.body))
  }

  @Delete('/:id', { scope: 'alerts:write' })
  remove(req: ById) {
    return this.service.remove(req.project, req.params.id)
  }

  @Put('/:id/silence', { scope: 'alerts:write' })
  silence(req: ById) {
    return this.service.silence(req.project, req.params.id, this.parse(silenceSchema, req.body).minutes)
  }

  @Delete('/:id/silence', { scope: 'alerts:write' })
  async unsilence(req: ById) {
    await this.service.silence(req.project, req.params.id, null)
  }

  /** "I'm on it": stops escalation for this firing. */
  @Put('/:id/ack', { scope: 'alerts:write' })
  ack(req: ById) {
    return this.service.ack(req.project, req.params.id, req.userEmail || 'an API key')
  }

  @Post('/:id/test', { scope: 'alerts:write' })
  test(req: ById) {
    return this.service.test(req.project, req.params.id)
  }
}

/** Channels' keys and webhook paths are for those who may change alerts; others see where they go. */
export const hideChannels = <T extends { channels: Channel[] }>(r: T): T => ({ ...r, channels: r.channels.map(withoutSecrets) })
