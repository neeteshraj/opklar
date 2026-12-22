import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get, Post, Put } from '../../../shared/di.ts'
import { ReportService } from './service.ts'

const settingsBody = z.strictObject({
  enabled: z.boolean(),
  recipients: z.array(z.string().trim().toLowerCase().max(254).pipe(z.email('must be an email address'))).max(50),
  // UTC: 0 is Sunday.
  weekday: z.number().int().min(0).max(6),
  hour: z.number().int().min(0).max(23),
})

/** The project's weekly reliability report: who gets it and when, a preview, and sending it now. */
@Controller('/v1/reports/weekly', ReportService)
export class ReportController extends BaseController<ReportService> {
  @Get()
  settings(req: FastifyRequest) {
    return this.service.settings(req.project)
  }

  @Put('', { scope: 'alerts:write' })
  save(req: FastifyRequest) {
    return this.service.save(req.project, this.parse(settingsBody, req.body))
  }

  /** The report as it would go now: subject, text and HTML (the console shows it in a sandboxed frame). */
  @Get('/preview')
  preview(req: FastifyRequest) {
    return this.service.preview(req.project)
  }

  @Post('/send', { scope: 'alerts:write' })
  send(req: FastifyRequest) {
    return this.service.send(req.project)
  }
}
