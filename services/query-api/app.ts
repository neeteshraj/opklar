// The query API: the console's backend. Builds the Fastify app from its modules; main.ts starts it.
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyRequest, LogController } from 'fastify'
import type { Redis } from 'ioredis'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { sep } from 'node:path'
import { log } from '../shared/runtime.ts'
import { chTime, type Db } from './lib/clickhouse.ts'
import { fail, isDryRun } from './lib/http.ts'
import { Auditor, audited } from './lib/audit.ts'
import { security } from './lib/security.ts'
import { DB, REDIS } from './lib/core.ts'
import { Container, mount } from '../shared/di.ts'
import { formerly } from '../shared/names.ts'
import { AlertController } from './modules/alerts/controller.ts'
import { AuditController } from './modules/audit/controller.ts'
import { HeartbeatController, ProbeController, UptimeController } from './modules/uptime/controller.ts'
import { PublicStatusController, StatusPageController } from './modules/status/controller.ts'
import { StatusService } from './modules/status/service.ts'
import { requestContext } from './lib/history.ts'
import { ConfigurationController } from './modules/configuration/controller.ts'
import { HistoryController } from './modules/history/controller.ts'
import { UptimeService } from './modules/uptime/service.ts'
import { ReplayController } from './modules/replays/controller.ts'
import { VitalsController } from './modules/vitals/controller.ts'
import { DeploymentController } from './modules/deployments/controller.ts'
import { ProfileController } from './modules/profiles/controller.ts'
import { AuthController, ProjectController, SamlAnswerController, sessionToken } from './modules/auth/controller.ts'
import { ScimController } from './modules/scim/controller.ts'
import { ProvisioningController } from './modules/scim/admin-controller.ts'
import { IncidentController } from './modules/incidents/controller.ts'
import { ReportController } from './modules/reports/controller.ts'
import { SecretController } from './modules/secrets/controller.ts'
import { SECRETS_KEY } from './modules/secrets/service.ts'
import { BROWSER_URL } from './modules/uptime/service.ts'
import { ReportService } from './modules/reports/service.ts'
import { ERROR_SCHEMA, ScimError, ScimService } from './modules/scim/service.ts'
import { AUTH_CONFIG, type AuthConfig, type Scope } from './modules/auth/schema.ts'
import { AuthService } from './modules/auth/service.ts'
import { NOTIFIER_CONFIG, type NotifierConfig } from './modules/alerts/notifier.ts'
import { AlertService } from './modules/alerts/service.ts'
import { AnalysisController } from './modules/analysis/controller.ts'
import { CatalogController } from './modules/catalog/controller.ts'
import { DashboardController } from './modules/dashboards/controller.ts'
import { EventStatsController } from './modules/events/controller.ts'
import { ExceptionController } from './modules/exceptions/controller.ts'
import { CalendarController, OncallController } from './modules/alerts/oncall-controller.ts'
import { PeopleController } from './modules/people/controller.ts'
import { ServerController } from './modules/server/controller.ts'
import { ServerService } from './modules/server/service.ts'
import { PipelineController } from './modules/pipelines/controller.ts'
import { SourceMapController } from './modules/sourcemaps/controller.ts'
import { SloController } from './modules/slos/controller.ts'
import { ViewController } from './modules/views/controller.ts'
import { InfraController } from './modules/infra/controller.ts'
import { ExternalController } from './modules/external/controller.ts'
import { UsageController } from './modules/usage/controller.ts'
import { AttributeController } from './modules/attributes/controller.ts'
import { LlmController } from './modules/llm/controller.ts'
import { LogController as LogsController } from './modules/logs/controller.ts'
import { MetricController } from './modules/metrics/controller.ts'
import { TraceController } from './modules/traces/controller.ts'

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS'])
/** Every module's controller; the container builds each with its service and repository. */
const CONTROLLERS = [
  ProjectController,
  ConfigurationController,
  HistoryController,
  CatalogController,
  EventStatsController,
  AnalysisController,
  TraceController,
  LogsController,
  MetricController,
  DashboardController,
  AlertController,
  ExceptionController,
  SloController,
  PipelineController,
  PeopleController,
  ServerController,
  OncallController,
  SourceMapController,
  ViewController,
  UsageController,
  AttributeController,
  LlmController,
  ExternalController,
  InfraController,
  AuditController,
  UptimeController,
  StatusPageController,
  ReplayController,
  VitalsController,
  DeploymentController,
  ProfileController,
  ProvisioningController,
  IncidentController,
  ReportController,
  SecretController,
]

declare module 'fastify' {
  interface FastifyRequest {
    /** The project the request reads: its API key's, or the signed-in user's chosen one. Every query is scoped to it. */
    project: string
    /** The signed-in user's id, when the request came with a session rather than an API key. */
    user: string
    /** The signed-in user's address, for the audit trail. */
    userEmail: string
    /** The API key's id (as Settings lists it), when the request came with one. */
    keyId: string
    /** Whether the caller may do what a scope allows in the project in use. API keys may (they act for the project). */
    can: (scope: Scope) => Promise<boolean>
    /** The probe agent's location, on /v1/probe routes. */
    probeLocation: string
  }
}

export type AppConfig = {
  /** The built console (console/dist); not served when missing. */
  consoleDir: string
  /** Fastify's trustProxy: which forwarded headers to believe for the client's address and scheme. */
  trustProxy: boolean | string
  /** Local console development only: an origin allowed to call this API from the browser. */
  corsOrigin?: string
  /** How often alert rules are evaluated. */
  alertEvalSeconds: number
  /** SECRETS_KEY: what check secrets are sealed with; null turns secrets off. */
  secretsKey: Buffer | null
  /** BROWSER_URL: the Chrome DevTools endpoint browser checks use; null: none. */
  browserUrl: string | null
  notifier: NotifierConfig
  auth: AuthConfig
}
export type AppDeps = {
  clickhouse: Db
  redis: Redis
  /** The project for an API key; nothing when the key is unknown. */
  authenticate: (key: string | undefined) => Promise<string | undefined>
  config: AppConfig
}

// The console has no inline scripts, so the policy can forbid every script that is not one of its own files.
const CONSOLE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // Style attributes come from the charts and the UI library; they cannot run code.
  "style-src 'self' 'unsafe-inline'",
  // Session replays redraw customers' pages, whose images and fonts are on their own sites. Scripts stay 'self'
  // only, and the replay's frame is sandboxed without scripts, so a recorded page can show but never run.
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https:",
  "media-src 'self' https:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ')

/**
 * Where a request goes, by its host: a status page's own domain serves that page and nothing else, at its root
 * and under /status/<slug> (the page's own links). Synchronous, as Fastify needs, so it reads a map kept fresh.
 */
export function routeByHost(domains: ReadonlyMap<string, string>, host: string | undefined, url: string) {
  const slug = domains.get((host ?? '').toLowerCase().replace(/:\d+$/, ''))
  if (!slug) return url
  const base = `/status/${slug}`
  if (url === base || url.startsWith(`${base}/`) || url.startsWith(`${base}?`)) return url
  return url === '/' ? base : url.startsWith('/?') ? `${base}${url.slice(1)}` : `${base}${url}`
}

export async function createApp({ clickhouse, redis, authenticate, config }: AppDeps) {
  // Filled once the status service exists; until then no host is a status page's.
  let statusDomains: ReadonlyMap<string, string> = new Map()
  const app: FastifyInstance = Fastify({
    rewriteUrl: (req) => routeByHost(statusDomains, req.headers.host, req.url ?? '/'),
    loggerInstance: log as FastifyBaseLogger,
    logController: new LogController({ disableRequestLogging: true }),
    // Fastify takes a boolean, hop count or addresses; the union trips its overloads, so it is narrowed here.
    trustProxy: config.trustProxy as boolean,
    // Bodies here are small (rules, dashboards, sign-in); nothing needs more.
    bodyLimit: 256 * 1024,
  })
  app.decorateRequest('project', '')
  app.decorateRequest('user', '')
  app.decorateRequest('userEmail', '')
  app.decorateRequest('keyId', '')
  app.decorateRequest('probeLocation', '')
  app.decorateRequest('can', null as unknown as FastifyRequest['can'])
  // Who is acting, for the setup history: read when a save happens, after sign-in has said who it is. A callback
  // hook, so every later hook and the handler run inside the context.
  app.addHook('onRequest', (req, _reply, done) => {
    requestContext.run({ actor: () => req.userEmail || (req.keyId ? `API key ${req.keyId}` : '') }, done)
  })
  // Every answer: never sniffed, never framed, never cached when it carries account data.
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff').header('x-frame-options', 'DENY').header('referrer-policy', 'no-referrer')
    if (req.url.startsWith('/v1/')) reply.header('cache-control', 'no-store')
    if (config.auth.secureCookies) reply.header('strict-transport-security', 'max-age=63072000; includeSubDomains')
  })
  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = err.statusCode ?? 500
    if (status >= 500) log.error({ err }, 'request failed')
    return reply.code(status).send({ error: status === 500 ? 'internal error' : err.message })
  })
  app.get('/healthz', async () => ({ status: 'ok' }))

  await serveConsole(app, config.consoleDir)
  if (config.corsOrigin) allowOrigin(app, config.corsOrigin)

  // The audit trail: every change, sign-in and refusal (and reads, when the server records them).
  const auditor = new Auditor(clickhouse)
  app.addHook('onResponse', async (req, reply) => {
    // Requests for no route at all (scanners, typos) are noise, not actions.
    const route = req.routeOptions.url
    if (!route) return
    const status = reply.statusCode
    const outcome = status < 400 ? 'ok' : status === 401 || status === 403 ? 'denied' : 'failed'
    const { reads } = req.routeOptions.config
    const dryRun = reads === 'dry_run' && isDryRun(req)
    // A refused question is a refusal like any other.
    if (!audited(req.method, route, (reads === true || dryRun) && outcome !== 'denied')) return
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {}
    const params = (req.params ?? {}) as Record<string, string>
    auditor.record({
      // Server settings cover every project: they belong to the server-wide trail, like sign-ins.
      project_id: route.startsWith('/v1/server/') ? '' : req.project || params.project || '',
      at: chTime(Date.now()),
      actor_kind: req.user ? 'user' : req.keyId ? 'api_key' : 'anonymous',
      actor_id: req.user || req.keyId || '',
      // Who tried, for sign-in and sign-up: the address they gave (never the password).
      actor_email: req.userEmail || (typeof body.email === 'string' ? body.email.slice(0, 254) : ''),
      // A dry run says so: without it, the entry would read like the change itself.
      action: `${req.method} ${route}${dryRun ? '?dry_run=true' : ''}`,
      // A person's id is personal data: the trail keeps a hash, enough to show a request was carried out.
      target: !Object.keys(params).length ? '' : route.startsWith('/v1/people/') ? JSON.stringify({ person: `sha256:${createHash('sha256').update(params.id ?? '').digest('hex')}` }) : JSON.stringify(params),
      fields: Object.keys(body).slice(0, 30),
      status,
      outcome,
      ip: req.ip,
      user_agent: (req.headers['user-agent'] ?? '').slice(0, 300),
    })
  })
  app.addHook('onClose', async () => auditor.close())

  const container = new Container().provide(DB, clickhouse).provide(REDIS, redis).provide(NOTIFIER_CONFIG, config.notifier).provide(AUTH_CONFIG, config.auth).provide(SECRETS_KEY, config.secretsKey).provide(BROWSER_URL, config.browserUrl)
  const auth = container.get(AuthService)
  // Sign-up and sign-in come before any key or session; their changes must still come from the console.
  await app.register(async (open) => {
    open.addHook('onRequest', async (req) => {
      if (!SAFE.has(req.method) && !auth.sameOrigin(req.headers.origin, `${req.protocol}://${req.headers.host}`)) throw fail(403, 'cross-site request refused')
    })
    mount(open, container, [AuthController])
  })

  // SAML answers, posted from the identity provider's site as a plain HTML form.
  await app.register(async (saml) => {
    saml.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 1024 * 1024 }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))))
    mount(saml, container, [SamlAnswerController])
  })

  // SCIM provisioning from the identity provider: its bearer token (SCIM_TOKEN) and nothing else opens it.
  const scim = container.get(ScimService)
  await app.register(async (prov) => {
    prov.addContentTypeParser('application/scim+json', { parseAs: 'string', bodyLimit: 1024 * 1024 }, (_req, body, done) => {
      try {
        done(null, JSON.parse(body as string))
      } catch {
        done(Object.assign(new Error('body is not JSON'), { statusCode: 400 }), undefined)
      }
    })
    prov.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
      const status = err instanceof ScimError ? err.status : (err.statusCode ?? 500)
      if (status >= 500) log.error({ err }, 'SCIM request failed')
      return reply
        .code(status)
        .type('application/scim+json')
        .send({ schemas: [ERROR_SCHEMA], status: String(status), ...(err instanceof ScimError && err.scimType ? { scimType: err.scimType } : {}), detail: status >= 500 ? 'internal error' : err.message })
    })
    prov.addHook('onRequest', async (req) => {
      // Who acted, for the audit trail: the identity provider.
      req.keyId = 'scim'
      if (!scim.enabled) throw new ScimError(404, 'SCIM provisioning is not set up on this server (set SCIM_TOKEN)')
      if (!scim.authorized(req.headers.authorization)) throw new ScimError(401, 'a valid bearer token is required')
    })
    mount(prov, container, [ScimController])
  })

  // Status pages on their own domains: the map the router reads, kept fresh for pages saved on other replicas.
  const statusService = container.get(StatusService)
  statusDomains = statusService.domains
  await statusService.refreshDomains().catch((err) => log.warn({ err: (err as Error).message }, 'status page domains not loaded yet'))
  setInterval(() => void statusService.refreshDomains().catch(() => {}), 30_000).unref()

  // Public status pages: open to anyone, their forms included (see PublicStatusController), sent as plain HTML forms.
  await app.register(async (pages) => {
    pages.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 4096 }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))))
    mount(pages, container, [PublicStatusController])
  })

  // Heartbeats: scheduled jobs calling with their check's token, whatever they send (curl -d, text, JSON).
  await app.register(async (beats) => {
    beats.addContentTypeParser('*', { parseAs: 'string', bodyLimit: 16 * 1024 }, (_req, body, done) => done(null, body))
    mount(beats, container, [HeartbeatController])
  })

  // On-call calendar feeds: open to anyone with the address.
  mount(app, container, [CalendarController])

  // Probe agents elsewhere: their location's token opens their checks and their results, and nothing else.
  const uptime = container.get(UptimeService)
  await app.register(async (probes) => {
    probes.addHook('onRequest', async (req) => {
      const found = await uptime.probeLocation(req.headers['x-probe-token']?.toString(), req.headers['x-probe-version']?.toString() ?? '')
      if (!found) throw fail(401, 'missing or unknown x-probe-token')
      req.project = found.project
      req.probeLocation = found.location
    })
    mount(probes, container, [ProbeController])
  })

  // Every other API route needs a query key or a session, and answers for one project only.
  await app.register(async (api) => {
    api.addHook('onRequest', async (req) => {
      const key = req.headers['x-api-key']?.toString()
      if (key) {
        const project = await authenticate(key).catch((err) => {
          log.error({ err }, 'key store unavailable')
          throw fail(503, 'key store unavailable')
        })
        if (!project) throw fail(401, 'missing or unknown x-api-key')
        req.project = project
        // The key's id, as Settings lists it: who acted, for the audit trail.
        req.keyId = createHash('sha256').update(key).digest('hex').slice(0, 12)
        req.can = async () => true
        return
      }
      const identity = await auth.identify(sessionToken(req, auth.cookieName))
      if (!identity) throw fail(401, 'sign in, or send a query key in x-api-key')
      // A cookie rides along on any request to this host: changes must come from the console itself (CSRF).
      if (!SAFE.has(req.method) && !auth.sameOrigin(req.headers.origin, `${req.protocol}://${req.headers.host}`)) throw fail(403, 'cross-site request refused')
      req.user = identity.user.id
      req.userEmail = identity.user.email
      req.can = (scope) => auth.authorize(req.project, identity.user.id, scope).then(() => true, () => false)
      // Where the server requires two-factor sign-in, an account without it can only set it up (under /v1/auth).
      if (security().require_2fa && !identity.user.two_factor) throw fail(403, 'this server requires two-factor sign-in: turn it on under Settings, Account')
      const wanted = (req.headers['x-opklar-project'] ?? req.headers['x-oriel-project'])?.toString()
      if (wanted) {
        await auth.assertMember(wanted, identity.user.id)
        req.project = wanted
      } else {
        req.project = (await auth.projects(identity.user.id))[0]?.id ?? ''
      }
      // Every change names the scope it needs (mount refuses one that does not); the person's role in the
      // project it acts on must grant it. That project is the route's own (/v1/projects/:project/...), or the
      // one in use.
      const scope = req.routeOptions.config.scope
      if (scope) await auth.authorize((req.params as { project?: string }).project ?? req.project, identity.user.id, scope as Scope)
    })
    mount(api, container, CONTROLLERS, { requireScopes: true })
  })

  const stopEvaluator = container.get(AlertService).startEvaluator(config.alertEvalSeconds)
  const stopReports = container.get(ReportService).startScheduler()
  const stopRetention = container.get(ServerService).startRefresh()
  const stopUptime = uptime.startRunner()
  app.addHook('onClose', async () => {
    stopEvaluator()
    stopReports()
    stopRetention()
    stopUptime()
  })
  return app
}

/** The console: a single-page app. Its client-side routes are not files, so they all get index.html. */
async function serveConsole(app: FastifyInstance, dir: string) {
  if (!existsSync(dir)) {
    log.warn({ consoleDir: dir }, 'console not built; run npm run build in console/')
    return
  }
  await app.register(fastifyStatic, {
    root: dir,
    prefix: '/console/',
    setHeaders: (res, file) => {
      res.header('x-content-type-options', 'nosniff')
      res.header('referrer-policy', 'no-referrer')
      res.header('content-security-policy', CONSOLE_CSP)
      res.header('cache-control', file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache')
      // The replay and vitals scripts run on customers' own pages, on other origins.
      if (file.endsWith('opklar-replay.js') || file.endsWith('opklar-vitals.js')) res.header('cross-origin-resource-policy', 'cross-origin')
    },
  })
  app.setNotFoundHandler((req, reply) => {
    // Files are at the top or in assets/. Deeper down a dot is part of a name: /people/ann@shop.com is a page.
    if (req.method === 'GET' && /^\/console\/(?!assets\/|[^/?]+\.[a-z0-9]+(\?|$))/i.test(req.url)) {
      return reply.header('content-security-policy', CONSOLE_CSP).header('cache-control', 'no-cache').sendFile('index.html')
    }
    return reply.code(404).send({ error: 'not found' })
  })
  // Where pages set up when Opklar was called Oriel load the scripts from.
  for (const file of ['opklar-replay.js', 'opklar-vitals.js']) app.get(`/console/${formerly(file)}`, (_req, reply) => reply.sendFile(file))
  app.get('/', async (_req, reply) => reply.redirect('/console/'))
  app.get('/console', async (_req, reply) => reply.redirect('/console/'))
}

/** Lets a console dev server on another origin call this API. */
function allowOrigin(app: FastifyInstance, origin: string) {
  app.addHook('onRequest', async (req, reply) => {
    if (req.headers.origin !== origin) return
    reply.header('access-control-allow-origin', origin).header('vary', 'origin')
    if (req.method === 'OPTIONS') {
      return reply.header('access-control-allow-headers', 'x-api-key, content-type').header('access-control-allow-methods', 'GET, POST, PUT, DELETE').code(204).send()
    }
  })
}
