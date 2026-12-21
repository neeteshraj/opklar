import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeRequest, encodeResponse, exportLogs, otlpDefinition, toEvents } from './otlp.ts'

const now = BigInt(Date.now()) * 1_000_000n
const kv = (key: string, value: object) => ({ key, value })
const request = {
  resourceLogs: [{
    resource: { attributes: [kv('service.name', { stringValue: 'billing' }), kv('device.id', { stringValue: 'dev_1' })] },
    scopeLogs: [{
      logRecords: [
        {
          timeUnixNano: String(now), eventName: 'invoice_paid',
          attributes: [kv('user.id', { stringValue: 'u1' }), kv('amount', { doubleValue: 149.5 }), kv('seats', { intValue: '3' })],
          body: { kvlistValue: { values: [kv('plan', { stringValue: 'pro' })] } },
        },
        {
          observedTimeUnixNano: String(now),
          attributes: [kv('event.name', { stringValue: 'feature_flag.evaluation' }), kv('feature_flag.key', { stringValue: 'new_checkout' }),
            kv('feature_flag.result.variant', { stringValue: 'on' }), kv('event.id', { stringValue: '0d6f1b3e-6c0a-4c56-9f2e-6b8c1f9d7a11' })],
          body: { stringValue: 'evaluated' },
        },
        { timeUnixNano: String(now), body: { stringValue: 'just a log line' } },
      ],
    }],
  }],
}

test('maps OTLP events, keeps a flag evaluation as an event with its attributes, skips plain logs', () => {
  const { events, skipped } = toEvents(request)
  assert.equal(skipped.length, 1)
  const [paid, flag] = events as any[]
  assert.equal(paid.event_name, 'invoice_paid')
  assert.equal(paid.timestamp, new Date(Number(now / 1_000_000n)).toISOString())
  assert.deepEqual([paid.user_id, paid.anonymous_id], ['u1', 'dev_1'])
  assert.deepEqual(paid.properties, { 'service.name': 'billing', 'device.id': 'dev_1', amount: 149.5, seats: 3, plan: 'pro' })
  assert.deepEqual([flag.event_name, flag.event_id], ['feature_flag.evaluation', '0d6f1b3e-6c0a-4c56-9f2e-6b8c1f9d7a11'])
  assert.deepEqual([flag.properties['feature_flag.key'], flag.properties['feature_flag.result.variant']], ['new_checkout', 'on'])
  assert.equal(flag.properties.body, 'evaluated')
})

test('a resent request gets the same event ids', () => {
  const ids = () => (toEvents(structuredClone(request)).events as any[]).map((e) => e.event_id)
  assert.deepEqual(ids(), ids())
  assert.match(ids()[0], /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('OTLP/HTTP protobuf decodes to the same events as OTLP/JSON', () => {
  const method = (otlpDefinition['opentelemetry.proto.collector.logs.v1.LogsService'] as any).Export
  const decoded = decodeRequest(method.requestSerialize(request)) as typeof request
  assert.deepEqual(toEvents(decoded), toEvents(request))
  assert.deepEqual(method.responseDeserialize(encodeResponse({ partialSuccess: { rejectedLogRecords: '2', errorMessage: 'x' } })), {
    partialSuccess: { rejectedLogRecords: '2', errorMessage: 'x' },
  })
})

test('reports rejected and skipped records as a partial success, in chunks of 1000', async () => {
  const many = { resourceLogs: [{ scopeLogs: [{ logRecords: Array.from({ length: 2500 }, (_, i) => ({ timeUnixNano: String(now), eventName: `e${i}` })) }] }] }
  const sizes: number[] = []
  const out = await exportLogs(many, async (body: any) => {
    sizes.push(body.events.length)
    return { batch_id: body.batch_id, accepted: body.events.length - 1, duplicates: 0, rejected: [{ index: 0, errors: ['bad'] }] }
  })
  assert.deepEqual(sizes, [1000, 1000, 500])
  assert.deepEqual(out.result, { partialSuccess: { rejectedLogRecords: '3', errorMessage: 'bad' } })
  assert.deepEqual((await exportLogs(request, async (b: any) => ({ batch_id: '', accepted: b.events.length, duplicates: 0, rejected: [] }))).result.partialSuccess?.rejectedLogRecords, '1')
})
