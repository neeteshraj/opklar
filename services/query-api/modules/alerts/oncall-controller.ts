import type { FastifyReply, FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { routeSchema, scheduleSchema } from './oncall.ts'
import { hideChannels } from './controller.ts'
import { OncallService } from './oncall-service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>

/** On-call: rotations of people, and routes that send alerts to them by severity and service. */
@Controller('/v1/oncall', OncallService)
export class OncallController extends BaseController<OncallService> {
  @Get()
  async overview(req: FastifyRequest) {
    const view = await this.service.overview(req.project)
    return (await req.can('alerts:write')) ? view : { ...view, routes: view.routes.map(hideChannels) }
  }

  @Post('/schedules', { scope: 'alerts:write', status: 201 })
  createSchedule(req: FastifyRequest) {
    return this.service.saveSchedule(req.project, null, this.parse(scheduleSchema, req.body))
  }

  @Put('/schedules/:id', { scope: 'alerts:write' })
  updateSchedule(req: ById) {
    return this.service.saveSchedule(req.project, req.params.id, this.parse(scheduleSchema, req.body))
  }

  @Delete('/schedules/:id', { scope: 'alerts:write' })
  removeSchedule(req: ById) {
    return this.service.remove(req.project, 'schedule', req.params.id)
  }

  @Post('/schedules/:id/calendar', { scope: 'alerts:write', status: 201 })
  openCalendar(req: ById) {
    return this.service.openCalendar(req.project, req.params.id)
  }

  @Delete('/schedules/:id/calendar', { scope: 'alerts:write' })
  closeCalendar(req: ById) {
    return this.service.closeCalendar(req.project, req.params.id)
  }

  @Post('/routes', { scope: 'alerts:write', status: 201 })
  createRoute(req: FastifyRequest) {
    return this.service.saveRoute(req.project, null, this.parse(routeSchema, req.body))
  }

  @Put('/routes/:id', { scope: 'alerts:write' })
  updateRoute(req: ById) {
    return this.service.saveRoute(req.project, req.params.id, this.parse(routeSchema, req.body))
  }

  @Delete('/routes/:id', { scope: 'alerts:write' })
  removeRoute(req: ById) {
    return this.service.remove(req.project, 'route', req.params.id)
  }
}

type Feed = FastifyRequest<{ Params: { id: string; file: string }; Querystring: { who?: string | string[] } }>

/** Calendar feeds: calendars cannot sign in, so the token in the address is the only secret. */
@Controller('/v1/calendar', OncallService)
export class CalendarController extends BaseController<OncallService> {
  @Get('/:id/:file')
  async feed(req: Feed, reply: FastifyReply) {
    const { who } = req.query
    const ics = await this.service.calendar(req.params.id, req.params.file.replace(/\.ics$/, ''), typeof who === 'string' ? who : undefined)
    return reply.type('text/calendar; charset=utf-8').send(ics)
  }
}
