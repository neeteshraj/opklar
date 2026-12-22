import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { CHANGE_KINDS } from '../../lib/history.ts'
import { Controller, Get, Post } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { HistoryService } from './service.ts'

const query = z.object({
  kind: z.enum(CHANGE_KINDS).optional(),
  id: z.string().max(64).optional(),
  /** The page after the last one seen: changes before this time. */
  before: z.iso.datetime({ offset: true }).transform((t) => Date.parse(t)).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})

const restoreBody = z.strictObject({ kind: z.enum(CHANGE_KINDS), id: z.string().min(1).max(64), at: z.string().min(10).max(40) })

/**
 * Who changed which part of the setup, and the settings before and after. For people who can change alerts:
 * the settings carry channels and steps as they were saved.
 */
@Controller('/v1/history', HistoryService)
export class HistoryController extends BaseController<HistoryService> {
  @Get('', { scope: 'alerts:write' })
  list(req: FastifyRequest) {
    return this.service.list(req.project, this.parse(query, req.query))
  }

  /** Saves the version a change recorded, as an edit; a deleted item comes back. */
  @Post('/restore', { scope: 'alerts:write' })
  async restore(req: FastifyRequest) {
    const { kind, id, at } = this.parse(restoreBody, req.body)
    // Dashboards and SLOs have permissions of their own.
    const scope = kind === 'dashboard' ? 'dashboards:write' : kind === 'slo' ? 'slos:write' : null
    if (scope && !(await req.can(scope))) throw fail(403, `restoring this needs ${scope}`)
    return this.service.restore(req.project, kind, id, at)
  }
}
