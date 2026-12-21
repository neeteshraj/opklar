import type { FastifyRequest } from 'fastify'
import { pipelineSchema } from '../../../shared/log-pipeline.ts'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { PipelineService } from './service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>

/** Log pipelines: rules applied to a project's logs before they are stored. */
@Controller('/v1/pipelines', PipelineService)
export class PipelineController extends BaseController<PipelineService> {
  @Get()
  async list(req: FastifyRequest) {
    return { pipelines: await this.service.list(req.project) }
  }

  /** Tries a pipeline on recent logs without saving it. Reading only: anyone in the project may. */
  @Post('/preview', { scope: false })
  preview(req: FastifyRequest) {
    return this.service.preview(req.project, this.parse(pipelineSchema, req.body))
  }

  @Post('', { scope: 'pipelines:write', status: 201 })
  create(req: FastifyRequest) {
    return this.service.create(req.project, this.parse(pipelineSchema, req.body))
  }

  @Put('/:id', { scope: 'pipelines:write' })
  update(req: ById) {
    return this.service.update(req.project, req.params.id, this.parse(pipelineSchema, req.body))
  }

  @Delete('/:id', { scope: 'pipelines:write' })
  remove(req: ById) {
    return this.service.remove(req.project, req.params.id)
  }
}
