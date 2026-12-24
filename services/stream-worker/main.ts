import { env, kafkaConnection, kafkaExtra, kafkaLogger, log, onShutdown } from '../shared/runtime.ts'
import { createClient } from '@clickhouse/client'
import { KafkaJS } from '@confluentinc/kafka-javascript'
import { Container } from '../shared/di.ts'
import { databaseOf } from '../shared/names.ts'
import { DB, PRODUCER, ROW_JSON } from '../shared/tokens.ts'
import { startConsumers } from './lib/consumer.ts'
import { EventConsumer } from './modules/events/consumer.ts'
import { LogConsumer } from './modules/logs/consumer.ts'
import { MetricConsumer } from './modules/metrics/consumer.ts'
import { SpanConsumer } from './modules/spans/consumer.ts'
import { ReplayConsumer } from './modules/replay/consumer.ts'
import { ProfileConsumer } from './modules/profiles/consumer.ts'

/** Every signal's consumer: each subscribes to its topic and its retry topic. */
const CONSUMERS = [EventConsumer, SpanConsumer, LogConsumer, MetricConsumer, ReplayConsumer, ProfileConsumer]

const clickhouse = createClient({
  url: env('CLICKHOUSE_URL'),
  request_timeout: 10_000,
  json: ROW_JSON,
  clickhouse_settings: {
    date_time_input_format: 'best_effort',
    // On by default in recent versions. It holds each insert for up to 200 ms hoping to merge it with
    // others; batches here are already full, so that only cuts throughput to below 10k events/s.
    async_insert: 0,
  },
})

const kafka = new KafkaJS.Kafka({ ...kafkaExtra(), kafkaJS: { ...kafkaConnection(), logger: kafkaLogger } })
const producer = kafka.producer({
  kafkaJS: { acks: -1, idempotent: true, compression: KafkaJS.CompressionTypes.LZ4 },
  'linger.ms': 5,
})
await producer.connect()

const container = new Container().provide(DB, clickhouse).provide(PRODUCER, producer)
const consumers = await startConsumers(kafka, container, CONSUMERS, { database: databaseOf(env('CLICKHOUSE_URL')), batchRows: 1000, batchWaitMs: 500, partitions: 6 })
log.info('stream worker started')

onShutdown(async () => {
  // disconnect() stops fetching, waits for running batches (and so for their flush), then commits.
  await Promise.all(consumers.map((c) => c.disconnect()))
  await producer.disconnect()
  await clickhouse.close()
})
