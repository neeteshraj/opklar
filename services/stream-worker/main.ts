import { env, kafkaLogger, log, meter, onShutdown } from '../shared/runtime.ts'
import { createClient } from '@clickhouse/client'
import { KafkaJS } from '@confluentinc/kafka-javascript'
import { context, propagation, SpanStatusCode, trace } from '@opentelemetry/api'
import { Redis } from 'ioredis'
import { setTimeout as sleep } from 'node:timers/promises'
import { TOPICS } from '../shared/event.ts'
import { attribute } from './attribution.ts'
import { createBatcher } from './batcher.ts'
import { createProcessor, type Incoming } from './processor.ts'

const BATCH_ROWS = 1000
const BATCH_WAIT_MS = 500
const PARTITIONS = 6

const tracer = trace.getTracer('splitstream')
const seconds = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30]
const advice = { explicitBucketBoundaries: seconds }
const outcomes = meter.createCounter('splitstream.worker.events', { description: 'Events processed, by outcome' })
// Start at zero: Prometheus cannot see an increase in a series that appears already counted.
for (const outcome of ['stored', 'retried', 'dead_lettered']) outcomes.add(0, { outcome })
const flushDuration = meter.createHistogram('splitstream.worker.flush.duration', { unit: 's', advice })
const insertDuration = meter.createHistogram('splitstream.worker.clickhouse_insert.duration', { unit: 's', advice })
const flushRows = meter.createHistogram('splitstream.worker.flush.rows', {
  advice: { explicitBucketBoundaries: [1, 10, 50, 100, 250, 500, 750, 1000] },
})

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

const process = createProcessor({
  attribute: (events) => attribute(redis, events),
  insert: async (rows) => {
    const start = performance.now()
    try {
      await clickhouse.insert({ table: 'raw_events', values: rows, format: 'JSONEachRow' })
    } finally {
      insertDuration.record((performance.now() - start) / 1000)
    }
  },
  produce: (topic, messages) => producer.send({ topic, messages }),
  recordDeadLetter: async (row) => {
    await clickhouse.insert({ table: 'dead_letters', values: [row], format: 'JSONEachRow' })
  },
  onOutcome: (outcome, count, err) => {
    outcomes.add(count, { outcome })
    if (err) log.warn({ err, outcome, count }, 'events not stored')
  },
})

function flush(source: string) {
  return async (messages: Incoming[]) => {
    const start = performance.now()
    // A batch has many parents. It continues the first one's trace and links to the rest.
    const parents = [...new Map(messages.map((m) => [m.headers.traceparent, m.headers])).values()]
      .filter((h) => h.traceparent)
      .map((h) => propagation.extract(context.active(), h))
    const links = parents.slice(1, 128).flatMap((c) => trace.getSpanContext(c) ?? []).map((context) => ({ context }))
    const attributes = { 'splitstream.source': source, 'messaging.batch.message_count': messages.length }
    await tracer.startActiveSpan('flush_batch', { links, attributes }, parents[0] ?? context.active(), async (span) => {
      try {
        await process(messages)
      } catch (err) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(err) })
        throw err
      } finally {
        span.end()
        flushRows.record(messages.length, { source })
        flushDuration.record((performance.now() - start) / 1000, { source })
      }
    })
  }
}

async function consume(topic: string, groupId: string) {
  const batcher = createBatcher(flush(topic), BATCH_ROWS, BATCH_WAIT_MS)
  const consumer = kafka.consumer({
    kafkaJS: { groupId, fromBeginning: true, autoCommit: true, autoCommitInterval: 1000 },
    'js.consumer.max.batch.size': BATCH_ROWS,
  })
  await consumer.connect()
  await consumer.subscribe({ topics: [topic] })
  await consumer.run({
    partitionsConsumedConcurrently: PARTITIONS,
    // Offsets are stored for commit only when this resolves, i.e. after the flush.
    eachBatch: async ({ batch }) => {
      const messages = batch.messages.map((m) => ({
        topic,
        partition: batch.partition,
        offset: m.offset,
        key: m.key ?? null,
        value: m.value ?? null,
        headers: Object.fromEntries(Object.entries(m.headers ?? {}).map(([k, v]) => [k, String(v)])),
      }))
      const due = Math.max(...messages.map((m) => Number(m.headers['retry-at'] ?? 0)))
      if (due > Date.now()) await sleep(due - Date.now())
      try {
        await batcher.add(messages)
      } catch (err) {
        log.error({ err, topic, partition: batch.partition }, 'flush failed, partition will be re-read')
        await sleep(1000)
        throw err
      }
    },
  })
  return consumer
}

const consumers = await Promise.all([
  consume(TOPICS.raw, 'splitstream-worker'),
  consume(TOPICS.retry, 'splitstream-worker-retry'),
])
log.info('stream worker started')

onShutdown(async () => {
  // disconnect() stops fetching, waits for running batches (and so for their flush), then commits.
  await Promise.all(consumers.map((c) => c.disconnect()))
  await producer.disconnect()
  await clickhouse.close()
  redis.disconnect()
})
