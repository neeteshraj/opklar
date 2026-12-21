import type { FastifyReply, FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { noticeSchema, pageSchema, updateSchema } from './schema.ts'
import { renderMessage } from './render.ts'
import { StatusService } from './service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>
type BySlug = FastifyRequest<{ Params: { slug: string } }>

/** Managing a project's status pages: reading is for everyone in it, changing is part of alerts:write. */
@Controller('/v1/status-pages', StatusService)
export class StatusPageController extends BaseController<StatusService> {
  @Get()
  async list(req: FastifyRequest) {
    const pages = await this.service.list(req.project)
    const counts = await this.service.subscriberCounts(pages.map((p) => p.id))
    return { can_email: this.service.canEmail, pages: pages.map((p) => ({ ...p, subscribers: counts[p.id] ?? 0 })) }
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

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
type WithToken = FastifyRequest<{ Params: { slug: string }; Querystring: { t?: string } }>

/** A small HTML answer: never cached, and the same CSP as the pages. */
function message(reply: FastifyReply, status: number, o: Parameters<typeof renderMessage>[0]) {
  return reply.code(status).header('content-type', 'text/html; charset=utf-8').header('content-security-policy', PAGE_CSP).header('cache-control', 'no-store').send(renderMessage(o))
}
const failure = (err: unknown) => ({ status: (err as { statusCode?: number }).statusCode ?? 500, text: (err as { statusCode?: number }).statusCode ? (err as Error).message : 'Something went wrong; try again later.' })

/**
 * The public pages, for anyone with the address: no sign-in, no key, and nothing but what the page shows. Its
 * forms are for strangers by design (and mail apps unsubscribe with a POST from elsewhere), so there is no
 * origin check here; subscribing sends nothing but a confirmation to the address itself.
 */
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
    const { subscribe: _, ...open } = summary
    return open
  }

  @Post('/:slug/subscribe', { scope: false, bodyLimit: 4096 })
  async subscribe(req: BySlug, reply: FastifyReply) {
    const slug = req.params.slug.toLowerCase()
    const back = `/status/${slug}`
    try {
      await this.service.subscribe(slug, String((req.body as { email?: unknown } | null)?.email ?? ''), req.ip)
      return message(reply, 200, { title: 'Status updates', heading: 'Check your inbox', text: 'If the address can receive email, a link to confirm is on its way. Nothing else is sent until it is opened.', back })
    } catch (err) {
      const f = failure(err)
      return message(reply, f.status, { title: 'Status updates', heading: 'That did not work', text: f.text, back })
    }
  }

  @Get('/:slug/confirm')
  async confirm(req: WithToken, reply: FastifyReply) {
    const slug = req.params.slug.toLowerCase()
    try {
      const page = await this.service.confirm(slug, req.query.t ?? '')
      return message(reply, 200, { title: page.title, heading: 'You are subscribed', text: `You will get an email when ${page.title} posts an incident or planned maintenance. Every email has a link to stop them.`, back: `/status/${slug}` })
    } catch (err) {
      const f = failure(err)
      return message(reply, f.status, { title: 'Status updates', heading: 'That did not work', text: f.text, back: `/status/${slug}` })
    }
  }

  /** From an email's link: a button, so a mail scanner opening links does not unsubscribe anyone. */
  @Get('/:slug/unsubscribe')
  unsubscribePage(req: WithToken, reply: FastifyReply) {
    const slug = req.params.slug.toLowerCase()
    return message(reply, 200, { title: 'Status updates', heading: 'Stop these emails?', text: 'You will no longer hear about incidents and maintenance from this page.', action: { label: 'Unsubscribe', to: `/status/${slug}/unsubscribe?t=${encodeURIComponent(req.query.t ?? '')}` }, back: `/status/${slug}` })
  }

  /** The button, and mail apps' one-click unsubscribe (RFC 8058), which POST here. */
  @Post('/:slug/unsubscribe', { scope: false, bodyLimit: 4096 })
  async unsubscribe(req: WithToken, reply: FastifyReply) {
    const slug = req.params.slug.toLowerCase()
    try {
      const page = await this.service.unsubscribe(slug, req.query.t ?? '')
      return message(reply, 200, { title: page.title, heading: 'Unsubscribed', text: `You will get no more emails from ${page.title}.`, back: `/status/${slug}` })
    } catch (err) {
      const f = failure(err)
      return message(reply, f.status, { title: 'Status updates', heading: 'That did not work', text: f.text, back: `/status/${slug}` })
    }
  }
}
