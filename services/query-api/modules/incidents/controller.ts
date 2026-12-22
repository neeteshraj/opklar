import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { DAY, windowSchema } from '../../lib/http.ts'
import { Controller, Get, Post, Put } from '../../../shared/di.ts'
import { IncidentService } from './service.ts'

const window = windowSchema(7 * DAY, 90 * DAY, 'at most 90 days at a time: alert history is kept 90 days')
const noteBody = z.strictObject({ text: z.string().trim().min(1).max(4000) })
const params = z.object({ id: z.string().min(1).max(200) })
const actionsQuery = z.object({ status: z.enum(['open', 'done', 'all']).default('open') })
const actionParams = params.extend({ index: z.coerce.number().int().min(0).max(99) })
const doneBody = z.strictObject({ done: z.boolean() })
const noiseQuery = z.object({ days: z.coerce.number().int().min(7).max(90).default(30) })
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

  /** Action items from every review; registered before /:id so it is not read as an incident id. */
  @Get('/actions')
  async actions(req: FastifyRequest) {
    return { actions: await this.service.actions(req.project, this.parse(actionsQuery, req.query).status) }
  }

  /** Which rules are noise, and what to change. */
  @Get('/noise')
  async noise(req: FastifyRequest) {
    return { rules: await this.service.noise(req.project, this.parse(noiseQuery, req.query).days) }
  }

  @Put('/:id/review/actions/:index', { scope: 'alerts:write' })
  setDone(req: FastifyRequest) {
    const p = this.parse(actionParams, req.params)
    return this.service.setActionDone(req.project, p.id, p.index, this.parse(doneBody, req.body).done, req.userEmail || 'an API key')
  }

  @Get('/:id')
  get(req: FastifyRequest) {
    return this.service.get(req.project, this.parse(params, req.params).id)
  }

  /** Replays of the people it touched. */
  @Get('/:id/replays')
  replays(req: FastifyRequest) {
    return this.service.touched(req.project, this.parse(params, req.params).id)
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
