import { env, kafkaLogger, log, onShutdown } from '../shared/runtime.ts'
import { createClient } from '@clickhouse/client'
import { KafkaJS } from '@confluentinc/kafka-javascript'
import { Redis } from 'ioredis'
import { Container } from '../shared/di.ts'
import { DB, PRODUCER, REDIS } from '../shared/tokens.ts'
import { startConsumers } from './lib/consumer.ts'
import { EventConsumer } from './modules/events/consumer.ts'
import { LogConsumer } from './modules/logs/consumer.ts'
import { MetricConsumer } from './modules/metrics/consumer.ts'
import { SpanConsumer } from './modules/spans/consumer.ts'

/** Every signal's consumer: each subscribes to its topic and its retry topic. */
const CONSUMERS = [EventConsumer, SpanConsumer, LogConsumer, MetricConsumer]

const redis = new Redis(env('REDIS_URL'), { maxRetriesPerRequest: 2, commandTimeout: 5000 })
redis.on('error', (err) => log.warn({ err: err.message }, 'redis unavailable'))

const clickhouse = createClient({
  url: env('CLICKHOUSE_URL'),
  request_timeout: 10_000,
  clickhouse_settings: {
    date_time_input_format: 'best_effort',
    // On by default in recent versions. It holds each insert for up to 200 ms hoping to merge it with
    // others; batches here are already full, so that only cuts throughput to below 10k events/s.
    async_insert: 0,
  },
})

const kafka = new KafkaJS.Kafka({ kafkaJS: { brokers: env('KAFKA_BROKERS').split(','), logger: kafkaLogger } })
const producer = kafka.producer({
  kafkaJS: { acks: -1, idempotent: true, compression: KafkaJS.CompressionTypes.LZ4 },
  'linger.ms': 5,
})
await producer.connect()

const container = new Container().provide(DB, clickhouse).provide(REDIS, redis).provide(PRODUCER, producer)
const consumers = await startConsumers(kafka, container, CONSUMERS, { batchRows: 1000, batchWaitMs: 500, partitions: 6 })
log.info('stream worker started')

onShutdown(async () => {
  // disconnect() stops fetching, waits for running batches (and so for their flush), then commits.
  await Promise.all(consumers.map((c) => c.disconnect()))
  await producer.disconnect()
  await clickhouse.close()
  redis.disconnect()
})
