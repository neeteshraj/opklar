import type { FastifyReply, FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { noticeSchema, pageSchema, updateSchema } from './schema.ts'
import { StatusService } from './service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>
type BySlug = FastifyRequest<{ Params: { slug: string } }>

/** Managing a project's status pages: reading is for everyone in it, changing is part of alerts:write. */
@Controller('/v1/status-pages', StatusService)
export class StatusPageController extends BaseController<StatusService> {
  @Get()
  async list(req: FastifyRequest) {
    return { pages: await this.service.list(req.project) }
  }

  @Post('', { scope: 'alerts:write', status: 201 })
  create(req: FastifyRequest) {
    return this.service.save(req.project, null, this.parse(pageSchema, req.body))
  }

  @Put('/:id', { scope: 'alerts:write' })
  update(req: ById) {
    return this.service.save(req.project, req.params.id, this.parse(pageSchema, req.body))
  }

  @Delete('/:id', { scope: 'alerts:write' })
  async remove(req: ById) {
    await this.service.remove(req.project, req.params.id)
  }

  @Get('/:id/notices')
  async notices(req: ById) {
    return { notices: await this.service.notices(req.project, req.params.id) }
  }

  /** Declares an incident or plans maintenance, with its first update. */
  @Post('/:id/notices', { scope: 'alerts:write', status: 201 })
  createNotice(req: ById) {
    return this.service.createNotice(req.project, req.params.id, this.parse(noticeSchema, req.body))
  }

  @Post('/:id/notices/:notice/updates', { scope: 'alerts:write', status: 201 })
  addUpdate(req: FastifyRequest<{ Params: { id: string; notice: string } }>) {
    return this.service.addUpdate(req.project, req.params.id, req.params.notice, this.parse(updateSchema, req.body))
  }

  @Delete('/:id/notices/:notice', { scope: 'alerts:write' })
  async removeNotice(req: FastifyRequest<{ Params: { id: string; notice: string } }>) {
    await this.service.removeNotice(req.project, req.params.id, req.params.notice)
  }
}

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

/** The public pages, for anyone with the address: no sign-in, no key, and nothing but what the page shows. */
@Controller('/status', StatusService)
export class PublicStatusController extends BaseController<StatusService> {
  @Get('/:slug')
  async page(req: BySlug, reply: FastifyReply) {
    const summary = await this.service.summary(req.params.slug.toLowerCase())
    reply.header('content-security-policy', PAGE_CSP).header('cache-control', 'public, max-age=30')
    if (!summary) return reply.code(404).header('content-type', 'text/plain; charset=utf-8').send('No status page here.')
    return reply.header('content-type', 'text/html; charset=utf-8').send(this.service.render(summary))
  }

  /** The same, for other tools: overall status, and per component its status, uptime and days. */
  @Get('/:slug/summary.json')
  async json(req: BySlug, reply: FastifyReply) {
    const summary = await this.service.summary(req.params.slug.toLowerCase())
    reply.header('cache-control', 'public, max-age=30').header('access-control-allow-origin', '*')
    if (!summary) return reply.code(404).send({ error: 'no status page here' })
    return summary
  }
}
