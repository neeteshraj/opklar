// Kafka entry points, declared like HTTP routes: @Subscribe(topic, group) on a @Consumer's method. Each
// subscription gets its own consumer group; its messages are batched across partitions and handed to the
// method, and offsets are committed only once the method resolves.
import type { KafkaJS } from '@confluentinc/kafka-javascript'
import { context, propagation, SpanStatusCode, trace } from '@opentelemetry/api'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Class, type Container, type Dependency, declarationOf, Injectable, recall, remember } from '../../shared/di.ts'
import { log, meter } from '../../shared/runtime.ts'
import { createBatcher } from './batcher.ts'
import type { Incoming } from './processor.ts'

type Subscription = { topic: string; group: string; handler: string | symbol; batchRows?: number }
const SUBSCRIPTIONS = Symbol('subscriptions')

/** A class of Kafka handlers. */
export const Consumer = (...deps: Dependency[]) => Injectable('consumer', deps)
/** Hands this topic's messages to the method, in batches, as consumer group `<database>-<group>`. */
export const Subscribe = (topic: string, group: string, o: { batchRows?: number } = {}) => (_handler: unknown, context: ClassMethodDecoratorContext) =>
  remember<Subscription>(context, SUBSCRIPTIONS, { topic, group, handler: context.name, ...o })

/**
 * `database` starts the name of every consumer group: an installation from when Opklar was called Oriel has the
 * database and the groups it had then, and so reads on from where it was.
 */
export type ConsumerOptions = { database: string; batchRows: number; batchWaitMs: number; partitions: number }

const tracer = trace.getTracer('opklar')
const advice = { explicitBucketBoundaries: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30] }
const flushDuration = meter.createHistogram('opklar.worker.flush.duration', { unit: 's', advice })
const flushRows = meter.createHistogram('opklar.worker.flush.rows', { advice: { explicitBucketBoundaries: [1, 10, 50, 100, 250, 500, 750, 1000] } })

/** One batch, in its own span: it continues the first message's trace and links to the rest. */
function traced(source: string, handle: (messages: Incoming[]) => Promise<void>) {
  return async (messages: Incoming[]) => {
    const start = performance.now()
    const parents = [...new Map(messages.map((m) => [m.headers.traceparent, m.headers])).values()]
      .filter((h) => h.traceparent)
      .map((h) => propagation.extract(context.active(), h))
    const links = parents.slice(1, 128).flatMap((c) => trace.getSpanContext(c) ?? []).map((context) => ({ context }))
    const attributes = { 'opklar.source': source, 'messaging.batch.message_count': messages.length }
    await tracer.startActiveSpan('flush_batch', { links, attributes }, parents[0] ?? context.active(), async (span) => {
      try {
        await handle(messages)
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

async function subscribe(kafka: KafkaJS.Kafka, s: Subscription, handle: (messages: Incoming[]) => Promise<void>, o: ConsumerOptions) {
  // Large rows (replay chunks) set a smaller batch of their own.
  const rows = s.batchRows ?? o.batchRows
  const batcher = createBatcher(traced(s.topic, handle), rows, o.batchWaitMs)
  const consumer = kafka.consumer({
    kafkaJS: { groupId: `${o.database}-${s.group}`, fromBeginning: true, autoCommit: true, autoCommitInterval: 1000 },
    'js.consumer.max.batch.size': rows,
  })
  await consumer.connect()
  await consumer.subscribe({ topics: [s.topic] })
  await consumer.run({
    partitionsConsumedConcurrently: o.partitions,
    // Offsets are stored for commit only when this resolves, i.e. after the flush.
    eachBatch: async ({ batch }) => {
      const messages: Incoming[] = batch.messages.map((m) => ({
        topic: s.topic,
        partition: batch.partition,
        offset: m.offset,
        key: m.key ?? null,
        value: m.value ?? null,
        headers: Object.fromEntries(Object.entries(m.headers ?? {}).map(([k, v]) => [k, String(v)])),
      }))
      // Retried messages wait until they are due.
      const due = Math.max(...messages.map((m) => Number(m.headers['retry-at'] ?? 0)))
      if (due > Date.now()) await sleep(due - Date.now())
      try {
        await batcher.add(messages)
      } catch (err) {
        log.error({ err, topic: s.topic, partition: batch.partition }, 'flush failed, partition will be re-read')
        await sleep(1000)
        throw err
      }
    },
  })
  return consumer
}

/** Starts a Kafka consumer for every @Subscribe of the given consumers. Returns them, for shutdown. */
export async function startConsumers(kafka: KafkaJS.Kafka, container: Container, consumers: Class[], options: ConsumerOptions) {
  const started: Promise<KafkaJS.Consumer>[] = []
  for (const cls of consumers) {
    if (declarationOf(cls)?.kind !== 'consumer') throw new Error(`${cls.name} is not a @Consumer`)
    const instance = container.get(cls) as Record<string | symbol, (messages: Incoming[]) => Promise<void>>
    for (const s of recall<Subscription>(cls, SUBSCRIPTIONS)) started.push(subscribe(kafka, s, instance[s.handler]!.bind(instance), options))
  }
  return Promise.all(started)
}
