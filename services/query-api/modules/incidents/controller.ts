import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { DAY, windowSchema } from '../../lib/http.ts'
import { Controller, Get, Post, Put } from '../../../shared/di.ts'
import { IncidentService } from './service.ts'

const window = windowSchema(7 * DAY, 90 * DAY, 'at most 90 days at a time: alert history is kept 90 days')
const noteBody = z.strictObject({ text: z.string().trim().min(1).max(4000) })
const params = z.object({ id: z.string().min(1).max(200) })
const text = z.string().max(20_000).default('')
const reviewBody = z.strictObject({
  summary: text,
  root_cause: text,
  went_well: text,
  went_badly: text,
  actions: z.array(z.strictObject({ text: z.string().trim().min(1).max(500), owner: z.string().trim().max(200).default(''), done: z.boolean().default(false) })).max(100).default([]),
})

/** Incidents: every firing of an alert rule, with its timeline. */
@Controller('/v1/incidents', IncidentService)
export class IncidentController extends BaseController<IncidentService> {
  @Get()
  async list(req: FastifyRequest) {
    return { incidents: await this.service.list(req.project, this.parse(window, req.query)) }
  }

  @Get('/:id')
  get(req: FastifyRequest) {
    return this.service.get(req.project, this.parse(params, req.params).id)
  }

  @Get('/:id/review')
  review(req: FastifyRequest) {
    return this.service.review(req.project, this.parse(params, req.params).id)
  }

  @Put('/:id/review', { scope: 'alerts:write' })
  saveReview(req: FastifyRequest) {
    return this.service.saveReview(req.project, this.parse(params, req.params).id, req.userEmail || 'an API key', this.parse(reviewBody, req.body))
  }

  /** Anyone who can work alerts can write in an incident. */
  @Post('/:id/notes', { scope: 'alerts:write', status: 201 })
  note(req: FastifyRequest) {
    if (!req.user) throw Object.assign(new Error('notes are written by people: sign in'), { statusCode: 403 })
    return this.service.addNote(req.project, this.parse(params, req.params).id, { id: req.user, email: req.userEmail }, this.parse(noteBody, req.body).text)
  }
}
