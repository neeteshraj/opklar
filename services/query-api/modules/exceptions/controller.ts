import type { FastifyRequest } from 'fastify'
import { Controller } from '../../lib/core.ts'
import { exceptionWindow, fingerprint, listQuery, statusBody } from './schema.ts'
import type { ExceptionService } from './service.ts'

type ByFingerprint = FastifyRequest<{ Params: { fingerprint: string } }>

export class ExceptionController extends Controller<ExceptionService> {
  list = async (req: FastifyRequest) => this.service.list(req.project, this.parse(exceptionWindow, req.query), this.parse(listQuery, req.query))

  get = async (req: ByFingerprint) =>
    this.service.get(req.project, this.parse(fingerprint, req.params.fingerprint), this.parse(exceptionWindow, req.query))

  setStatus = async (req: ByFingerprint) =>
    this.service.setStatus(req.project, this.parse(fingerprint, req.params.fingerprint), this.parse(statusBody, req.body).status)
}
