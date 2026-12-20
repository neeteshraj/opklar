import { env, log, onShutdown } from '../shared/runtime.ts'
import { createClient } from '@clickhouse/client'
import Fastify, { LogController } from 'fastify'
import { Redis } from 'ioredis'
import { z } from 'zod'
import { createAuthenticator } from '../shared/auth.ts'
import { fail, problems } from './errors.ts'
import { registerAnalysis } from './analysis.ts'
import { registerTraces } from './traces.ts'
import { registerCatalog } from './catalog.ts'
import { registerEventStats } from './events.ts'
import fastifyStatic from '@fastify/static'
import { existsSync } from 'node:fs'
import { sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { consolePolicies } from './console-csp.ts'
import { compare, sampleRatio } from './stats.ts'

const clickhouse = createClient({ url: env('CLICKHOUSE_URL'), request_timeout: 10_000 })
const redis = new Redis(env('REDIS_URL'), { enableOfflineQueue: false, maxRetriesPerRequest: 0, commandTimeout: 1000 })
redis.on('error', (err) => log.warn({ err: err.message }, 'redis unavailable'))
const authenticate = createAuthenticator(redis, 'query')

const name = z.string().min(1).max(128)
const querySchema = z.strictObject({
  metric: name,
  // Defaults to the variant named "control", else the first variant alphabetically.
  control: name.optional(),
  // "control:50,variant_b:50"; weights are relative. Defaults to an equal split of the variants seen.
  split: z
    .string()
    .regex(/^[^:,]+:\d+(\.\d+)?(,[^:,]+:\d+(\.\d+)?)+$/, 'must look like control:50,variant_b:50')
    .transform((s) => new Map(s.split(',').map((part) => part.split(':') as [string, string]).map(([v, w]) => [v, Number(w)])))
    .refine((m) => [...m.values()].every((w) => w > 0), 'weights must be positive')
    .optional(),
})

const app = Fastify({ loggerInstance: log, logController: new LogController({ disableRequestLogging: true }) })
app.decorateRequest('project', '')
declare module 'fastify' {
  interface FastifyRequest {
    project: string
  }
}

app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
  const status = err.statusCode ?? 500
  if (status >= 500) log.error({ err }, 'request failed')
  return reply.code(status).send({ error: status === 500 ? 'internal error' : err.message })
})

app.get('/healthz', async () => ({ status: 'ok' }))

// The console: a static Next.js export, served from CONSOLE_DIR (see console/). Every page carries a CSP that
// allows its own inline scripts by hash and nothing else.
const consoleDir = process.env.CONSOLE_DIR ?? fileURLToPath(new URL('../../console/out', import.meta.url))
if (existsSync(consoleDir)) {
  const csp = consolePolicies()
  await app.register(fastifyStatic, {
    root: consoleDir,
    prefix: '/console/',
    redirect: true,
    setHeaders: (res, file, stat) => {
      res.header('x-content-type-options', 'nosniff')
      res.header('referrer-policy', 'no-referrer')
      if (file.endsWith('.html')) {
        res.header('content-security-policy', csp(file, stat.mtimeMs))
        res.header('cache-control', 'no-cache')
      } else if (file.includes(`${sep}_next${sep}static${sep}`)) {
        res.header('cache-control', 'public, max-age=31536000, immutable')
      }
    },
  })
  app.get('/', async (_req, reply) => reply.redirect('/console/'))
} else {
  log.warn({ consoleDir }, 'console not built; run npm run build in console/')
}

// Local console development only: lets `next dev` on another origin call this API.
if (process.env.CORS_ORIGIN) {
  const origin = process.env.CORS_ORIGIN
  app.addHook('onRequest', async (req, reply) => {
    if (req.headers.origin !== origin) return
    reply.header('access-control-allow-origin', origin).header('vary', 'origin')
    if (req.method === 'OPTIONS') {
      return reply.header('access-control-allow-headers', 'x-api-key, content-type').header('access-control-allow-methods', 'GET').code(204).send()
    }
  })
}

app.register(async (api) => {
  api.addHook('onRequest', async (req) => {
    const project = await authenticate(req.headers['x-api-key']?.toString()).catch((err) => {
      log.error({ err }, 'key store unavailable')
      throw fail(503, 'key store unavailable')
    })
    if (!project) throw fail(401, 'missing or unknown x-api-key')
    req.project = project
  })

  registerEventStats(api, clickhouse)
  registerCatalog(api, clickhouse)
  registerAnalysis(api, clickhouse)
  registerTraces(api, clickhouse)

  api.get('/v1/experiments', async (req) => {
    const rows = await clickhouse.query({
      query: `
        SELECT experiment_id, toUInt32(uniqExactMerge(subjects)) AS visitors,
               formatDateTime(min(hour), '%FT%TZ', 'UTC') AS first_seen, formatDateTime(max(hour), '%FT%TZ', 'UTC') AS last_seen
        FROM experiment_conversion_rollups WHERE project_id = {project:String}
        GROUP BY experiment_id ORDER BY max(hour) DESC LIMIT 1000`,
      query_params: { project: req.project },
      format: 'JSONEachRow',
    })
    return { experiments: await rows.json() }
  })

  api.get<{ Params: { id: string } }>('/v1/experiments/:id/results', async (req) => {
    const query = querySchema.safeParse(req.query)
    if (!query.success) throw fail(400, problems(query.error))
    const { metric, split } = query.data

    const result = await clickhouse.query({
      query: `
        SELECT variant,
               toUInt32(uniqExactMerge(subjects)) AS visitors,
               toUInt32(uniqExactMergeIf(subjects, event_name = {metric:String})) AS conversions
        FROM experiment_conversion_rollups
        WHERE project_id = {project:String} AND experiment_id = {experiment:String}
        GROUP BY variant ORDER BY variant`,
      query_params: { project: req.project, experiment: req.params.id, metric },
      format: 'JSONEachRow',
    })
    const arms = await result.json<{ variant: string; visitors: number; conversions: number }>()
    if (arms.length === 0) throw fail(404, 'no data for this experiment')
    const control = query.data.control ?? (arms.some((a) => a.variant === 'control') ? 'control' : arms[0]!.variant)
    const baseline = arms.find((a) => a.variant === control)
    if (!baseline) throw fail(400, `control: no data for variant "${control}"; seen: ${arms.map((a) => a.variant).join(', ')}`)

    const observed = new Map(arms.map((a) => [a.variant, a.visitors]))
    const weights = split ?? new Map(arms.map((a) => [a.variant, 1]))
    const unexpected = arms.map((a) => a.variant).filter((v) => !weights.has(v))
    if (unexpected.length) throw fail(400, `split: missing weight for ${unexpected.join(', ')}`)
    return {
      experiment_id: req.params.id,
      metric,
      control,
      variants: arms.map((a) => ({
        ...a,
        conversion_rate: a.conversions / a.visitors,
        vs_control: a === baseline ? null : compare(baseline, a),
      })),
      sample_ratio: sampleRatio(observed, weights),
    }
  })
})

await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 8081) })
onShutdown(async () => {
  await app.close()
  await clickhouse.close()
  redis.disconnect()
})
