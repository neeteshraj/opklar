import { env, kafkaLogger, log, meter, onShutdown } from '../shared/runtime.ts'
import { KafkaJS } from '@confluentinc/kafka-javascript'
import Fastify, { LogController } from 'fastify'
import { Redis } from 'ioredis'
import { createGunzip } from 'node:zlib'
import { createAuthenticator } from '../shared/auth.ts'
import { createGrpcServer } from './grpc.ts'
import { createIngestor, IngestError, MAX_BATCH, type IngestResult } from './ingest.ts'
import { decodeRequest, encodeResponse, exportLogs, type ExportLogsRequest } from './otlp.ts'
import { createSpanIngestor, decodeTraces, encodeTracesResponse } from './traces.ts'
import { createSignalProducer } from './signals.ts'
import { createMetricIngestor, decodeMetrics, encodeMetricsResponse } from './metrics.ts'
import type { ExportMetricsRequest } from '../shared/metric.ts'
import { type ExportLogsRequest as LogsRequest, type LogRow, toLogRows } from '../shared/log.ts'
import { TOPICS } from '../shared/event.ts'
import type { ExportTraceRequest } from '../shared/span.ts'

const rateLimit = Number(process.env.RATE_LIMIT_EVENTS_PER_SEC ?? 20_000)
if (!(rateLimit >= MAX_BATCH)) throw new Error(`RATE_LIMIT_EVENTS_PER_SEC must be a number >= ${MAX_BATCH}`)

const eventsTotal = meter.createCounter('oriel.ingest.events', { description: 'Events received, by outcome' })
const pointsTotal = meter.createCounter('oriel.ingest.metric_points', { description: 'Metric data points received' })
const logsTotal = meter.createCounter('oriel.ingest.logs', { description: 'Log records received' })
const spansTotal = meter.createCounter('oriel.ingest.spans', { description: 'Spans received, by outcome' })
const redisErrors = meter.createCounter('oriel.ingest.redis_fail_open', {
  description: 'Redis failures ignored by ingestion (rate limiting and dedupe skipped)',
})
redisErrors.add(0)
const duration = meter.createHistogram('oriel.ingest.duration', {
  unit: 's',
  description: 'Time to acknowledge a batch',
  advice: { explicitBucketBoundaries: [0.002, 0.005, 0.01, 0.015, 0.025, 0.05, 0.1, 0.25, 1, 5] },
})

const redis = new Redis(env('REDIS_URL'), { enableOfflineQueue: false, maxRetriesPerRequest: 0, commandTimeout: 250 })
redis.on('error', (err) => log.warn({ err: err.message }, 'redis unavailable'))

const producer = new KafkaJS.Kafka({ kafkaJS: { brokers: env('KAFKA_BROKERS').split(','), logger: kafkaLogger } }).producer({
  kafkaJS: { acks: -1, idempotent: true, compression: KafkaJS.CompressionTypes.LZ4 },
  'linger.ms': 5,
  'message.timeout.ms': 5000,
})
await producer.connect()

const authenticate = createAuthenticator(redis, 'ingest')
const ingest = createIngestor({
  redis,
  produce: (topic, messages) => producer.send({ topic, messages }),
  rateLimit,
  dedupeTtlSeconds: Number(process.env.DEDUPE_TTL_SECONDS ?? 600),
  onRedisError: () => redisErrors.add(1),
})

type Transport = 'http' | 'grpc' | 'otlp_http' | 'otlp_grpc'

/** Authenticates, then lets `run` ingest as that project. Every transport goes through here. */
async function handle<T>(
  transport: Transport,
  apiKey: string | undefined,
  run: (ingest: (body: unknown) => Promise<IngestResult>, project: string) => Promise<T>,
): Promise<T> {
  const start = performance.now()
  let status = 500
  try {
    const project = await authenticate(apiKey).catch((err) => {
      throw new IngestError(503, 'key store unavailable, retry the batch', err)
    })
    if (!project) throw new IngestError(401, 'missing or unknown x-api-key')
    const result = await run(async (body) => {
      const r = await ingest(project, body)
      eventsTotal.add(r.accepted, { transport, result: 'accepted' })
      eventsTotal.add(r.duplicates, { transport, result: 'duplicate' })
      eventsTotal.add(r.rejected.length, { transport, result: 'rejected' })
      return r
    }, project)
    status = 202 // acknowledged, whatever the transport calls it
    return result
  } catch (err) {
    if (err instanceof IngestError) status = err.status
    if (status >= 500) log.error({ err }, 'ingest failed')
    throw err
  } finally {
    duration.record((performance.now() - start) / 1000, { transport, status })
  }
}

const sendSignal = createSignalProducer({
  redis,
  produce: (topic, messages) => producer.send({ topic, messages }),
  onRedisError: () => redisErrors.add(1),
})
const ingestSpans = createSpanIngestor(sendSignal, Number(process.env.RATE_LIMIT_SPANS_PER_SEC ?? 100_000))
const LOG_LIMIT = Number(process.env.RATE_LIMIT_LOGS_PER_SEC ?? 100_000)
const ingestMetrics = createMetricIngestor(sendSignal, Number(process.env.RATE_LIMIT_METRIC_POINTS_PER_SEC ?? 100_000))

async function handleMetrics(transport: 'otlp_http' | 'otlp_grpc', apiKey: string | undefined, request: unknown) {
  return handle(transport, apiKey, async (_ingest, project) => {
    const out = await ingestMetrics(project, request as ExportMetricsRequest)
    pointsTotal.add(out.accepted, { transport })
    return out.response
  })
}

async function handleTraces(transport: 'otlp_http' | 'otlp_grpc', apiKey: string | undefined, request: unknown) {
  const start = performance.now()
  let status = 500
  try {
    const project = await authenticate(apiKey).catch((err) => {
      throw new IngestError(503, 'key store unavailable, retry the request', err)
    })
    if (!project) throw new IngestError(401, 'missing or unknown x-api-key')
    const out = await ingestSpans(project, request as ExportTraceRequest)
    spansTotal.add(out.accepted, { transport, result: 'accepted' })
    spansTotal.add(out.rejected, { transport, result: 'rejected' })
    status = 202
    return out.response
  } catch (err) {
    if (err instanceof IngestError) status = err.status
    if (status >= 500) log.error({ err }, 'span ingest failed')
    throw err
  } finally {
    duration.record((performance.now() - start) / 1000, { transport: `${transport}_traces`, status })
  }
}

// Every log record is stored as a log; records with an event name also become product events.
async function handleOtlp(transport: 'otlp_http' | 'otlp_grpc', apiKey: string | undefined, request: unknown) {
  return handle(transport, apiKey, async (ingest, project) => {
    const rows = toLogRows(project, request as LogsRequest)
    await sendSignal<LogRow>(project, rows, { topic: TOPICS.logs, limit: LOG_LIMIT, unit: 'logs', key: (r) => r.trace_id || r.id })
    logsTotal.add(rows.length, { transport })
    await exportLogs(request as ExportLogsRequest, ingest)
    return {}
  })
}

const app = Fastify({ loggerInstance: log, logController: new LogController({ disableRequestLogging: true }), bodyLimit: 2 * 1024 * 1024 })

// Fastify counts bodyLimit on the stream returned here, so gzip bombs are cut off at 2 MiB too.
app.addHook('preParsing', async (req, _reply, payload) => {
  if (req.headers['content-encoding'] !== 'gzip') return payload
  const gunzip = createGunzip()
  let received = 0
  payload.on('error', (err) => gunzip.destroy(err))
  payload.on('data', (chunk: Buffer) => {
    received += chunk.length
  })
  Object.defineProperty(gunzip, 'receivedEncodedLength', { get: () => received })
  gunzip.on('error', (err) => Object.assign(err, { statusCode: 400 }))
  return payload.pipe(gunzip)
})

app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
  const status = err instanceof IngestError ? err.status : (err.statusCode ?? 500)
  if (status === 429 || status === 503) reply.header('retry-after', '1')
  if (status >= 500 && !(err instanceof IngestError)) log.error({ err }, 'request failed')
  return reply.code(status).send({ error: status === 500 ? 'internal error' : err.message })
})

app.post('/v1/events/batch', async (req, reply) => {
  const result = await handle('http', req.headers['x-api-key']?.toString(), (ingest) => ingest(req.body))
  return reply.code(result.accepted + result.duplicates > 0 ? 202 : 400).send(result)
})
// OTLP/HTTP logs, protobuf or JSON: lets OpenTelemetry-instrumented services send events directly.
// OTLP/HTTP protobuf: each route decodes its own message type.
app.addContentTypeParser('application/x-protobuf', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))
const isProtobuf = (req: { headers: Record<string, unknown> }) => String(req.headers['content-type'] ?? '').startsWith('application/x-protobuf')
function decode(req: { body: unknown; headers: Record<string, unknown> }, decoder: (b: Buffer) => unknown, what: string) {
  if (!isProtobuf(req)) return req.body ?? {}
  try {
    return decoder(req.body as Buffer)
  } catch {
    throw new IngestError(400, `body is not an OTLP ${what}`)
  }
}
app.post('/v1/logs', async (req, reply) => {
  const result = await handleOtlp('otlp_http', req.headers['x-api-key']?.toString(), decode(req, decodeRequest, 'ExportLogsServiceRequest'))
  return isProtobuf(req) ? reply.type('application/x-protobuf').send(encodeResponse(result)) : reply.send(result)
})

// OTLP/HTTP metrics.
app.post('/v1/metrics', async (req, reply) => {
  const result = await handleMetrics('otlp_http', req.headers['x-api-key']?.toString(), decode(req, decodeMetrics, 'ExportMetricsServiceRequest'))
  return isProtobuf(req) ? reply.type('application/x-protobuf').send(encodeMetricsResponse(result)) : reply.send(result)
})

// OTLP/HTTP traces.
app.post('/v1/traces', async (req, reply) => {
  const result = await handleTraces('otlp_http', req.headers['x-api-key']?.toString(), decode(req, decodeTraces, 'ExportTraceServiceRequest'))
  return isProtobuf(req) ? reply.type('application/x-protobuf').send(encodeTracesResponse(result)) : reply.send(result)
})
app.get('/healthz', async () => ({ status: 'ok' }))

const grpc = createGrpcServer({
  ingestBatch: (apiKey, body) => handle('grpc', apiKey, (ingest) => ingest(body)),
  exportLogs: (apiKey, request) => handleOtlp('otlp_grpc', apiKey, request),
  exportTraces: (apiKey, request) => handleTraces('otlp_grpc', apiKey, request),
  exportMetrics: (apiKey, request) => handleMetrics('otlp_grpc', apiKey, request),
})
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 8080) })
await grpc.listen(Number(process.env.GRPC_PORT ?? 50051))

onShutdown(async () => {
  await Promise.all([app.close(), grpc.close()])
  await producer.disconnect()
  redis.disconnect()
})
