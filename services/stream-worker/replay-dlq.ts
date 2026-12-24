// Inspect dead letters and put them back on the topic they came from. Run it with:
//   make replay-dlq -- --since=1h --error=SchemaError --dry-run
// Rows are stored once however often they are replayed, but profiles, and spans in the per-minute counts, count each time.
import { KafkaJS } from '@confluentinc/kafka-javascript'
import { parseArgs } from 'node:util'
import { TOPICS } from '../shared/event.ts'
import { kafkaConnection, kafkaExtra } from '../shared/runtime.ts'

const { values: args } = parseArgs({
  options: { since: { type: 'string', default: '24h' }, error: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } },
})
const [, amount, unit] = /^(\d+)([smhd])$/.exec(args.since) ?? []
if (!amount || !unit) throw new Error('--since must look like 30m, 1h or 7d')
const since = Date.now() - Number(amount) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[unit]!

// Run from a laptop against the local stack unless told otherwise.
process.env.KAFKA_BROKERS ??= 'localhost:19092'
const kafka = new KafkaJS.Kafka({
  ...kafkaExtra(),
  kafkaJS: { ...kafkaConnection(), logLevel: KafkaJS.logLevel.ERROR },
})
const admin = kafka.admin()
await admin.connect()
// Stop at the offsets that exist now, so events that fail again are not replayed in a loop.
const pending = new Map(
  (await admin.fetchTopicOffsets(TOPICS.dlq)).filter((p) => Number(p.high) > Number(p.low)).map((p) => [p.partition, Number(p.high)]),
)

const producer = kafka.producer({ kafkaJS: { acks: -1, idempotent: true } })
await producer.connect()
const groupId = `replay-dlq-${crypto.randomUUID()}`
const consumer = kafka.consumer({
  kafkaJS: { groupId, fromBeginning: true, autoCommit: false },
})
let matched = 0
if (pending.size > 0) {
  const finished = Promise.withResolvers<void>()
  await consumer.connect()
  await consumer.subscribe({ topics: [TOPICS.dlq] })
  await consumer.run({
    eachMessage: async ({ partition, message: m }) => {
      const end = pending.get(partition)
      if (end === undefined) return
      const h = Object.fromEntries(Object.entries(m.headers ?? {}).map(([k, v]) => [k, String(v)]))
      const reason = `${h['error-type']}: ${h['error-message']}`
      if (Number(m.offset) < end && Number(m.timestamp) >= since && (!args.error || reason.includes(args.error))) {
        try {
          if (!args['dry-run']) {
            const headers: Record<string, string> = h.traceparent ? { traceparent: h.traceparent } : {}
            await producer.send({ topic: h['source-topic'] || TOPICS.raw, messages: [{ key: m.key ?? null, value: m.value, headers }] })
          }
        } catch (err) {
          return finished.reject(err)
        }
        matched++
        console.log(`${h['failed-at']} [${h['error-stack-hash']}] ${reason}\n  ${m.value?.toString().slice(0, 300)}`)
      }
      if (Number(m.offset) >= end - 1) pending.delete(partition)
      if (pending.size === 0) finished.resolve()
    },
  })
  await finished.promise
  await consumer.disconnect()
  await admin.deleteGroups([groupId])
}
await producer.disconnect()
await admin.disconnect()
console.log(`${matched} event(s) ${args['dry-run'] ? 'would be replayed' : 'replayed'}`)
process.exit(0)
