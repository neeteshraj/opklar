// The query API: the console's backend. Builds the Fastify app from its modules; main.ts starts it.
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyPluginAsync, LogController } from 'fastify'
import type { Redis } from 'ioredis'
import { existsSync } from 'node:fs'
import { sep } from 'node:path'
import { log } from '../shared/runtime.ts'
import type { Db } from './lib/clickhouse.ts'
import { fail } from './lib/http.ts'
import { AlertController } from './modules/alerts/controller.ts'
import { type NotifierConfig, Notifier } from './modules/alerts/notifier.ts'
import { AlertRepository } from './modules/alerts/repository.ts'
import { alertRoutes } from './modules/alerts/routes.ts'
import { AlertService } from './modules/alerts/service.ts'
import { AnalysisController } from './modules/analysis/controller.ts'
import { AnalysisRepository } from './modules/analysis/repository.ts'
import { analysisRoutes } from './modules/analysis/routes.ts'
import { AnalysisService } from './modules/analysis/service.ts'
import { CatalogController } from './modules/catalog/controller.ts'
import { CatalogRepository } from './modules/catalog/repository.ts'
import { catalogRoutes } from './modules/catalog/routes.ts'
import { CatalogService } from './modules/catalog/service.ts'
import { DashboardController } from './modules/dashboards/controller.ts'
import { DashboardRepository } from './modules/dashboards/repository.ts'
import { dashboardRoutes } from './modules/dashboards/routes.ts'
import { DashboardService } from './modules/dashboards/service.ts'
import { EventStatsController } from './modules/events/controller.ts'
import { EventStatsRepository } from './modules/events/repository.ts'
import { eventStatsRoutes } from './modules/events/routes.ts'
import { EventStatsService } from './modules/events/service.ts'
import { ExceptionController } from './modules/exceptions/controller.ts'
import { ExceptionRepository } from './modules/exceptions/repository.ts'
import { exceptionRoutes } from './modules/exceptions/routes.ts'
import { ExceptionService } from './modules/exceptions/service.ts'
import { ExperimentController } from './modules/experiments/controller.ts'
import { ExperimentRepository } from './modules/experiments/repository.ts'
import { experimentRoutes } from './modules/experiments/routes.ts'
import { ExperimentService } from './modules/experiments/service.ts'
import { LogController as LogsController } from './modules/logs/controller.ts'
import { LogRepository } from './modules/logs/repository.ts'
import { logRoutes } from './modules/logs/routes.ts'
import { LogService } from './modules/logs/service.ts'
import { MetricController } from './modules/metrics/controller.ts'
import { MetricRepository } from './modules/metrics/repository.ts'
import { metricRoutes } from './modules/metrics/routes.ts'
import { MetricService } from './modules/metrics/service.ts'
import { TraceController } from './modules/traces/controller.ts'
import { TraceRepository } from './modules/traces/repository.ts'
import { traceRoutes } from './modules/traces/routes.ts'
import { TraceService } from './modules/traces/service.ts'

declare module 'fastify' {
  interface FastifyRequest {
    /** The project the request's API key belongs to. Every query is scoped to it. */
    project: string
  }
}

export type AppConfig = {
  /** The built console (console/dist); not served when missing. */
  consoleDir: string
  /** Local console development only: an origin allowed to call this API from the browser. */
  corsOrigin?: string
  /** How often alert rules are evaluated. */
  alertEvalSeconds: number
  notifier: NotifierConfig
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
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ')

export async function createApp({ clickhouse, redis, authenticate, config }: AppDeps) {
  const app: FastifyInstance = Fastify({ loggerInstance: log as FastifyBaseLogger, logController: new LogController({ disableRequestLogging: true }) })
  app.decorateRequest('project', '')
  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = err.statusCode ?? 500
    if (status >= 500) log.error({ err }, 'request failed')
    return reply.code(status).send({ error: status === 500 ? 'internal error' : err.message })
  })
  app.get('/healthz', async () => ({ status: 'ok' }))

  await serveConsole(app, config.consoleDir)
  if (config.corsOrigin) allowOrigin(app, config.corsOrigin)

  // Each module: Repository → Service → Controller, and its routes.
  const metrics = new MetricService(new MetricRepository(clickhouse))
  const alerts = new AlertService(new AlertRepository(clickhouse, redis), metrics, new Notifier(config.notifier))
  const modules: FastifyPluginAsync[] = [
    catalogRoutes(new CatalogController(new CatalogService(new CatalogRepository(clickhouse)))),
    eventStatsRoutes(new EventStatsController(new EventStatsService(new EventStatsRepository(clickhouse)))),
    analysisRoutes(new AnalysisController(new AnalysisService(new AnalysisRepository(clickhouse)))),
    experimentRoutes(new ExperimentController(new ExperimentService(new ExperimentRepository(clickhouse)))),
    traceRoutes(new TraceController(new TraceService(new TraceRepository(clickhouse)))),
    logRoutes(new LogsController(new LogService(new LogRepository(clickhouse)))),
    metricRoutes(new MetricController(metrics)),
    dashboardRoutes(new DashboardController(new DashboardService(new DashboardRepository(clickhouse)))),
    alertRoutes(new AlertController(alerts)),
    exceptionRoutes(new ExceptionController(new ExceptionService(new ExceptionRepository(clickhouse)))),
  ]

  // Every API route needs a key, and answers for that key's project only.
  await app.register(async (api) => {
    api.addHook('onRequest', async (req) => {
      const project = await authenticate(req.headers['x-api-key']?.toString()).catch((err) => {
        log.error({ err }, 'key store unavailable')
        throw fail(503, 'key store unavailable')
      })
      if (!project) throw fail(401, 'missing or unknown x-api-key')
      req.project = project
    })
    for (const routes of modules) await api.register(routes)
  })

  const stopEvaluator = alerts.startEvaluator(config.alertEvalSeconds)
  app.addHook('onClose', async () => stopEvaluator())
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
    },
  })
  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && req.url.startsWith('/console/') && !/\.[a-z0-9]+$/i.test(req.url.split('?')[0]!)) {
      return reply.header('content-security-policy', CONSOLE_CSP).header('cache-control', 'no-cache').sendFile('index.html')
    }
    return reply.code(404).send({ error: 'not found' })
  })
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
