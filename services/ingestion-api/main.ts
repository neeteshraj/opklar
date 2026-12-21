import { env, kafkaConnection, kafkaExtra, kafkaLogger, log, onShutdown } from '../shared/runtime.ts'
import { KafkaJS } from '@confluentinc/kafka-javascript'
import { Redis } from 'ioredis'
import { Container } from '../shared/di.ts'
import { PRODUCER, REDIS } from '../shared/tokens.ts'
import { createGrpcServer, createHttpServer } from './app.ts'
import { INGEST_CONFIG } from './lib/config.ts'

const redis = new Redis(env('REDIS_URL'), { enableOfflineQueue: false, maxRetriesPerRequest: 0, commandTimeout: 250 })
redis.on('error', (err) => log.warn({ err: err.message }, 'redis unavailable'))

const producer = new KafkaJS.Kafka({ ...kafkaExtra(), kafkaJS: { ...kafkaConnection(), logger: kafkaLogger } }).producer({
  kafkaJS: { acks: -1, idempotent: true, compression: KafkaJS.CompressionTypes.LZ4 },
  // How long the producer waits to fill a batch: the floor under every acknowledgement's latency.
  'linger.ms': Number(process.env.KAFKA_LINGER_MS ?? 1),
  'message.timeout.ms': 5000,
})
await producer.connect()

const limit = (name: string, fallback: number) => Number(process.env[name] ?? fallback)
const container = new Container()
  .provide(REDIS, redis)
  .provide(PRODUCER, producer)
  .provide(INGEST_CONFIG, {
    limits: {
      events: limit('RATE_LIMIT_EVENTS_PER_SEC', 20_000),
      spans: limit('RATE_LIMIT_SPANS_PER_SEC', 100_000),
      logs: limit('RATE_LIMIT_LOGS_PER_SEC', 100_000),
      points: limit('RATE_LIMIT_METRIC_POINTS_PER_SEC', 100_000),
      replay: limit('RATE_LIMIT_REPLAY_CHUNKS_PER_SEC', 200),
      profiles: limit('RATE_LIMIT_PROFILE_STACKS_PER_SEC', 50_000),
    },
    dedupeTtlSeconds: limit('DEDUPE_TTL_SECONDS', 600),
  })

const http = createHttpServer(container)
const grpc = createGrpcServer(container)
await http.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 8080) })
await grpc.listen(Number(process.env.GRPC_PORT ?? 50051))

onShutdown(async () => {
  await Promise.all([http.close(), grpc.close()])
  await producer.disconnect()
  redis.disconnect()
})
