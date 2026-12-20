import type { FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Get, Put } from '../../../shared/di.ts'
import { exceptionWindow, fingerprint, listQuery, statusBody } from './schema.ts'
import { ExceptionService } from './service.ts'

type ByFingerprint = FastifyRequest<{ Params: { fingerprint: string } }>

@Controller('/v1/exceptions', ExceptionService)
export class ExceptionController extends BaseController<ExceptionService> {
  @Get()
  list(req: FastifyRequest) {
    return this.service.list(req.project, this.parse(exceptionWindow, req.query), this.parse(listQuery, req.query))
  }

  @Get('/:fingerprint')
  get(req: ByFingerprint) {
    return this.service.get(req.project, this.parse(fingerprint, req.params.fingerprint), this.parse(exceptionWindow, req.query))
  }

  @Put('/:fingerprint/status')
  setStatus(req: ByFingerprint) {
    return this.service.setStatus(req.project, this.parse(fingerprint, req.params.fingerprint), this.parse(statusBody, req.body).status)
  }
}
