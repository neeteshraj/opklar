import type { FastifyReply, FastifyRequest } from 'fastify'
import { BaseController } from '../../lib/core.ts'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { hideChannels } from '../alerts/controller.ts'
import { z } from 'zod'
import { DAY, repeated, windowSchema } from '../../lib/http.ts'
import { uptimeQuerySchema } from '../dashboards/schema.ts'
import { checkSchema } from './schema.ts'
import { UptimeService } from './service.ts'

type ById = FastifyRequest<{ Params: { id: string } }>
const locationBody = z.strictObject({ name: z.string().trim().min(1).max(60) })

/**
 * Uptime checks: HTTP(S) probes this server runs on an interval, with availability, response time, TLS
 * certificate expiry, and notifications when a check goes down. Changing them is part of alerts:write.
 */
const recordingBody = z.strictObject({ url: z.url({ protocol: /^https?$/ }).max(2048) })
const inputBody = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('click'), x: z.number().min(0).max(1280), y: z.number().min(0).max(800) }),
  z.strictObject({ type: z.literal('text'), text: z.string().min(1).max(2000) }),
  z.strictObject({ type: z.literal('key'), key: z.enum(['Enter', 'Tab', 'Escape', 'Backspace']) }),
  z.strictObject({ type: z.literal('scroll'), dy: z.number().min(-5000).max(5000) }),
  z.strictObject({ type: z.literal('expect'), text: z.string().trim().min(1).max(500) }),
  z.strictObject({ type: z.literal('goto'), url: z.url({ protocol: /^https?$/ }).max(2048) }),
])

const vitalsWindow = windowSchema(7 * DAY, 90 * DAY, 'at most 90 days: uptime results are kept 90 days')
const seriesQuery = uptimeQuerySchema.omit({ source: true, check: true }).extend({ check: repeated(z.string().max(64)).optional(), step: z.coerce.number().int().min(60).max(86_400).optional() })

@Controller('/v1/uptime', UptimeService)
export class UptimeController extends BaseController<UptimeService> {
  @Get()
  async list(req: FastifyRequest) {
    const checks = await this.service.list(req.project)
    // browser: whether this server has a browser for browser checks (BROWSER_URL).
    return { browser: this.service.browser, checks: (await req.can('alerts:write')) ? checks : checks.map((c) => hideSteps(hideChannels(c))) }
  }

  @Get('/locations')
  async locations(req: FastifyRequest) {
    return { locations: await this.service.locations(req.project) }
  }

  @Post('/locations', { scope: 'alerts:write', status: 201 })
  addLocation(req: FastifyRequest) {
    return this.service.addLocation(req.project, this.parse(locationBody, req.body).name)
  }

  @Delete('/locations/:id', { scope: 'alerts:write' })
  async removeLocation(req: ById) {
    await this.service.removeLocation(req.project, req.params.id)
  }

  // ---------- recording a browser journey (in this server's browser) ----------

  @Post('/recordings', { scope: 'alerts:write', status: 201 })
  startRecording(req: FastifyRequest) {
    return this.service.startRecording(req.project, req.user, this.parse(recordingBody, req.body).url)
  }

  /** The page as it is now, as a JPEG (204 until the first frame); its address in x-page-url. */
  @Get('/recordings/:id/frame', { scope: 'alerts:write' })
  frame(req: ById, reply: FastifyReply) {
    const { frame, url } = this.service.frame(req.project, req.user, req.params.id)
    reply.header('cache-control', 'no-store').header('x-page-url', encodeURI(url))
    return frame ? reply.type('image/jpeg').send(frame) : reply.code(204).send()
  }

  @Post('/recordings/:id/input', { scope: 'alerts:write' })
  input(req: ById) {
    return this.service.input(req.project, req.user, req.params.id, this.parse(inputBody, req.body))
  }

  @Delete('/recordings/:id', { scope: 'alerts:write', status: 200 })
  stopRecording(req: ById) {
    return this.service.stopRecording(req.project, req.user, req.params.id)
  }

  /** Uptime results as a series, for dashboard panels: the same query alert rules use. */
  @Get('/series')
  series(req: FastifyRequest) {
    const { step, check, ...q } = this.parse(seriesQuery, req.query)
    return this.service.series(req.project, { source: 'uptime', ...q, check }, this.parse(vitalsWindow, req.query), step)
  }

  /** Web vitals from every browser check, over the last week. */
  @Get('/vitals')
  async browserVitals(req: FastifyRequest) {
    return { checks: await this.service.browserVitals(req.project) }
  }

  @Get('/:id/vitals')
  vitals(req: ById) {
    return this.service.vitals(req.project, req.params.id, this.parse(vitalsWindow, req.query))
  }

  /** The latest failure's screenshot of a browser check, as a JPEG. */
  @Get('/:id/screenshot')
  async screenshot(req: ById, reply: FastifyReply) {
    const shot = await this.service.screenshot(req.project, req.params.id)
    return reply.type('image/jpeg').header('cache-control', 'private, max-age=60').header('x-taken-at', shot.at).header('x-taken-from', shot.location ?? 'server').send(Buffer.from(shot.image, 'base64'))
  }

  @Get('/:id')
  async get(req: ById) {
    const check = await this.service.get(req.project, req.params.id)
    if (await req.can('alerts:write')) return check
    // The ping address lets anyone report the job: only people who can change checks see it.
    return { ...hideSteps(hideChannels(check)), ...('heartbeat' in check && check.heartbeat ? { heartbeat: { ...check.heartbeat, token: null } } : {}) }
  }

  @Post('', { scope: 'alerts:write', status: 201 })
  create(req: FastifyRequest) {
    return this.service.create(req.project, this.parse(checkSchema, req.body))
  }

  // Probing an address the person chose is a change-level power: it reaches whatever this server can.
  /** Every check as JSON: for people who can change checks, as it carries their channels and steps. */
  @Get('/export', { scope: 'alerts:write' })
  exportAll(req: FastifyRequest) {
    return this.service.exportAll(req.project)
  }

  /** Checks from an export: created, or updated when one has the same name; all or none. */
  @Post('/import', { scope: 'alerts:write', bodyLimit: 4 * 1024 * 1024 })
  importAll(req: FastifyRequest) {
    return this.service.importAll(req.project, req.body)
  }

  /** Pauses or resumes all checks with a tag at once. */
  @Post('/enabled', { scope: 'alerts:write' })
  setEnabled(req: FastifyRequest) {
    const { tag, enabled } = this.parse(z.strictObject({ tag: z.string().trim().min(1).max(40), enabled: z.boolean() }), req.body)
    return this.service.setEnabled(req.project, tag, enabled)
  }

  @Post('/try', { scope: 'alerts:write' })
  tryOut(req: FastifyRequest) {
    return this.service.tryOut(req.project, this.parse(checkSchema, req.body))
  }

  @Put('/:id', { scope: 'alerts:write' })
  update(req: ById) {
    return this.service.update(req.project, req.params.id, this.parse(checkSchema, req.body))
  }

  @Delete('/:id', { scope: 'alerts:write' })
  async remove(req: ById) {
    await this.service.remove(req.project, req.params.id)
  }

  /** "I'm on it": stops escalation for this outage. */
  @Put('/:id/ack', { scope: 'alerts:write' })
  ack(req: ById) {
    return this.service.ack(req.project, req.params.id, req.userEmail || 'an API key')
  }

  @Post('/:id/run', { scope: 'alerts:write' })
  run(req: ById) {
    return this.service.runNow(req.project, req.params.id)
  }
}

/** A screenshot's base64, at most: a JPEG at quality 60 of a page is a few hundred KB. */
const SHOT_MAX = 3 * 1024 * 1024

const resultsBody = z.array(
  z.object({
    check_id: z.string().max(64),
    at: z.iso.datetime({ offset: true }),
    ok: z.boolean(),
    status: z.number().int().min(0).max(999),
    duration_ms: z.number().min(0).max(120_000),
    error: z.string().max(2000).default(''),
    cert_expires_at: z.iso.datetime({ offset: true }).nullable().default(null),
    // From a browser check: its page's timings, and a JPEG of the page when it failed.
    timings: z.record(z.string(), z.number().nullable()).nullable().optional(),
    screenshot: z.base64().max(SHOT_MAX).nullable().optional(),
  }),
).max(1000)

/**
 * For probe agents running elsewhere, by their location's token (x-probe-token): the checks to probe, and
 * where to send the results. Nothing else of the project is reachable with that token.
 */
@Controller('/v1/probe', UptimeService)
export class ProbeController extends BaseController<UptimeService> {
  @Get('/checks')
  async checks(req: FastifyRequest) {
    return { location: req.probeLocation, checks: await this.service.agentChecks(req.project, req.probeLocation, req.headers['x-probe-version']?.toString()) }
  }

  @Post('/results', { scope: false, bodyLimit: 16 * 1024 * 1024 })
  report(req: FastifyRequest) {
    return this.service.report(req.project, req.probeLocation, this.parse(resultsBody, req.body))
  }
}

type ByToken = FastifyRequest<{ Params: { token: string }; Body: unknown }>
/** What a job sends with /fail: its error, as text or as {"message": …}; at most 500 characters are kept. */
const messageOf = (body: unknown) => (typeof body === 'string' ? body : typeof body === 'object' && body && 'message' in body ? String((body as { message: unknown }).message) : '')

/**
 * Heartbeats: a scheduled job calls its check's address when it finishes (GET or POST), /start when it begins,
 * and /fail when it fails. Open to anyone with the address; the token in it is the only secret.
 */
@Controller('/v1/heartbeat', UptimeService)
export class HeartbeatController extends BaseController<UptimeService> {
  @Get('/:token')
  ok(req: ByToken) {
    return this.service.beat(req.params.token, 'ok').then(() => 'ok\n')
  }
  @Post('/:token', { scope: false })
  okPost(req: ByToken) {
    return this.ok(req)
  }
  @Get('/:token/start')
  start(req: ByToken) {
    return this.service.beat(req.params.token, 'start').then(() => 'ok\n')
  }
  @Post('/:token/start', { scope: false })
  startPost(req: ByToken) {
    return this.start(req)
  }
  @Get('/:token/fail')
  fail(req: ByToken) {
    return this.service.beat(req.params.token, 'fail').then(() => 'ok\n')
  }
  @Post('/:token/fail', { scope: false, bodyLimit: 16 * 1024 })
  failPost(req: ByToken) {
    return this.service.beat(req.params.token, 'fail', messageOf(req.body)).then(() => 'ok\n')
  }
}

/**
 * For people who cannot change checks: a step's header values and body may hold credentials (an API key, a
 * password to log in with), so they see that something is sent, not what.
 */
const MASK = '••••••'
export function hideSteps<T extends { steps?: { headers: Record<string, string>; body: string }[] }>(c: T): T {
  return { ...c, steps: (c.steps ?? []).map((s) => ({ ...s, headers: Object.fromEntries(Object.keys(s.headers).map((k) => [k, MASK])), body: s.body ? MASK : '' })) }
}
