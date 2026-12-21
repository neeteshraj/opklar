import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { SourceMapService } from './service.ts'

/** A release as services report it in service.version, and a map's file name: the script's plus .map. */
const release = z.string().regex(/^[\w.+@-]{1,128}$/, 'a release is up to 128 letters, digits and . _ + @ -')
const file = z.string().regex(/^[\w.@+~-]{1,250}\.map$/, 'a map file is the script name plus .map, without a path')
const resolveBody = z.strictObject({ release: z.string().max(128), stacktrace: z.string().max(65_536) })

type Upload = FastifyRequest<{ Params: { release: string; file: string } }>

/**
 * Source maps for minified browser code. Upload one per script after each build, under the release the app
 * reports as service.version; the exceptions page then shows the original file, line and code.
 */
@Controller('/v1/sourcemaps', SourceMapService)
export class SourceMapController extends BaseController<SourceMapService> {
  @Get()
  async list(req: FastifyRequest) {
    return { releases: await this.service.list(req.project) }
  }

  @Put('/:release/:file', { scope: 'sourcemaps:write', bodyLimit: 64 * 1024 * 1024 })
  upload(req: Upload) {
    return this.service.upload(req.project, this.parse(release, req.params.release), this.parse(file, req.params.file), req.body)
  }

  @Delete('/:release', { scope: 'sourcemaps:write' })
  remove(req: FastifyRequest<{ Params: { release: string } }>) {
    return this.service.remove(req.project, this.parse(release, req.params.release))
  }

  /** Maps a stack trace back to source. Reading only: anyone in the project may. */
  @Post('/resolve', { scope: false })
  resolve(req: FastifyRequest) {
    const body = this.parse(resolveBody, req.body)
    return this.service.resolve(req.project, body.release, body.stacktrace)
  }
}
