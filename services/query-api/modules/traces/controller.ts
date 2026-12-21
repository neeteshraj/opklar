import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { HOUR } from '../../lib/http.ts'
import { retainedWindow } from '../../lib/retention.ts'
import { Controller, Get, Put } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { compareQuery, searchQuery, seriesQuery, serviceSettingsSchema, windowOf } from './schema.ts'
import { TraceService } from './service.ts'

type ServiceRequest = FastifyRequest<{ Params: { service: string } }>

@Controller('/v1', TraceService)
export class TraceController extends BaseController<TraceService> {
  @Get('/services')
  async services(req: FastifyRequest) {
    return { services: await this.service.services(req.project, this.parse(retainedWindow('rollups', HOUR), req.query)) }
  }

  /** Operations across all services, for the overview. */
  @Get('/operations')
  async operations(req: FastifyRequest) {
    return { operations: await this.service.operations(req.project, this.parse(retainedWindow('rollups', HOUR), req.query)) }
  }

  @Get('/services/:service')
  serviceDetail(req: ServiceRequest) {
    return this.service.service(req.project, req.params.service, this.parse(retainedWindow('rollups', HOUR), req.query))
  }

  @Get('/services/:service/settings')
  settings(req: ServiceRequest) {
    return this.service.settings(req.project, req.params.service)
  }

  /** The Apdex threshold and key operations, set by the service's owners. */
  @Put('/services/:service/settings', { scope: 'services:configure' })
  saveSettings(req: ServiceRequest) {
    return this.service.saveSettings(req.project, req.params.service, this.parse(serviceSettingsSchema, req.body))
  }

  @Get('/services/:service/versions')
  versions(req: ServiceRequest) {
    return this.service.versions(req.project, req.params.service, this.parse(retainedWindow('traces', HOUR), req.query))
  }

  @Get('/services/:service/dependencies')
  dependencies(req: ServiceRequest) {
    return this.service.dependencies(req.project, req.params.service, this.parse(windowOf(24 * 7), req.query))
  }

  @Get('/traces')
  search(req: FastifyRequest) {
    const q = this.parse(searchQuery, req.query)
    return this.service.search(req.project, q, this.parse(retainedWindow('traces', HOUR), { from: q.from, to: q.to }))
  }

  /** What sets the failed or slow requests apart from the rest. */
  @Get('/traces/compare')
  compare(req: FastifyRequest) {
    const q = this.parse(compareQuery, req.query)
    return this.service.compare(req.project, q, this.parse(retainedWindow('traces', HOUR), { from: q.from, to: q.to }))
  }

  /** A trace measure over time, for dashboard panels. */
  @Get('/traces/series')
  series(req: FastifyRequest) {
    return this.service.series(req.project, this.parse(seriesQuery, req.query), this.parse(retainedWindow('rollups', HOUR), req.query))
  }

  @Get('/traces/:trace')
  trace(req: FastifyRequest<{ Params: { trace: string } }>) {
    if (!/^[0-9a-fA-F]{32}$/.test(req.params.trace)) throw fail(400, 'trace id must be 32 hex characters')
    return this.service.trace(req.project, req.params.trace)
  }

  @Get('/service-map')
  serviceMap(req: FastifyRequest) {
    return this.service.serviceMap(req.project, this.parse(windowOf(24), req.query))
  }
}
