import { env, kafkaLogger, log, meter, onShutdown } from '../shared/runtime.ts'
import { KafkaJS } from '@confluentinc/kafka-javascript'
import Fastify, { LogController } from 'fastify'
import { Redis } from 'ioredis'
import { createGunzip } from 'node:zlib'
import { createAuthenticator } from '../shared/auth.ts'
import { createGrpcServer } from './grpc.ts'
import { createIngestor, IngestError, MAX_BATCH } from './ingest.ts'

const rateLimit = Number(process.env.RATE_LIMIT_EVENTS_PER_SEC ?? 20_000)
if (!(rateLimit >= MAX_BATCH)) throw new Error(`RATE_LIMIT_EVENTS_PER_SEC must be a number >= ${MAX_BATCH}`)

const eventsTotal = meter.createCounter('splitstream.ingest.events', { description: 'Events received, by outcome' })
const redisErrors = meter.createCounter('splitstream.ingest.redis_fail_open', {
  description: 'Redis failures ignored by ingestion (rate limiting and dedupe skipped)',
})
redisErrors.add(0)
const duration = meter.createHistogram('splitstream.ingest.duration', {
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

async function handle(transport: 'http' | 'grpc', apiKey: string | undefined, body: unknown) {
  const start = performance.now()
  let status = 500
  try {
    const project = await authenticate(apiKey).catch((err) => {
      throw new IngestError(503, 'key store unavailable, retry the batch', err)
    })
    if (!project) throw new IngestError(401, 'missing or unknown x-api-key')
    const result = await ingest(project, body)
    eventsTotal.add(result.accepted, { transport, result: 'accepted' })
    eventsTotal.add(result.duplicates, { transport, result: 'duplicate' })
    eventsTotal.add(result.rejected.length, { transport, result: 'rejected' })
    status = 202
    return result
  } catch (err) {
    if (err instanceof IngestError) status = err.status
    if (status >= 500) log.error({ err }, 'ingest failed')
    throw err
  } finally {
    duration.record((performance.now() - start) / 1000, { transport, status })
  }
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
  const result = await handle('http', req.headers['x-api-key']?.toString(), req.body)
  return reply.code(result.accepted + result.duplicates > 0 ? 202 : 400).send(result)
})
app.get('/healthz', async () => ({ status: 'ok' }))

const grpc = createGrpcServer((apiKey, body) => handle('grpc', apiKey, body))
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 8080) })
await grpc.listen(Number(process.env.GRPC_PORT ?? 50051))

onShutdown(async () => {
  await Promise.all([app.close(), grpc.close()])
  await producer.disconnect()
  redis.disconnect()
})
