// What the worker could never store is refused at the door, and the sender is told: the rest of the request goes through.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LogIngestService } from '../modules/logs/service.ts'
import { MetricIngestService } from '../modules/metrics/service.ts'
import { SpanIngestService } from '../modules/traces/service.ts'
import type { IngestConfig } from './config.ts'
import { SignalPublisher } from './signals.ts'

const config = { limits: { spans: 100, logs: 100, points: 100 } } as IngestConfig
const queued: any[] = []
const signals = new SignalPublisher({ allow: async () => true } as never, { send: async (_topic: string, messages: { value: string }[]) => queued.push(...messages.map((m) => JSON.parse(m.value))) } as never)
const time = `${BigInt(Date.now()) * 1_000_000n}`
const [trace, id] = ['a'.repeat(32), 'b'.repeat(16)]

test('spans, points and records that can never be stored are refused with the first reason', async () => {
  const spans = [{ traceId: 'abcd', spanId: id, name: 'GET /cart', startTimeUnixNano: time }, { traceId: trace, spanId: id, name: 'GET /', startTimeUnixNano: time }]
  assert.deepEqual(await new SpanIngestService(signals, config).ingest('p', { resourceSpans: [{ scopeSpans: [{ spans }] }] }, 'otlp_http'), { partialSuccess: { rejectedSpans: '1', errorMessage: 'span "GET /cart": trace_id: must be 16 bytes' } })
  assert.deepEqual(queued.splice(0).map((r) => r.name), ['GET /'])

  const dataPoints = [{ asDouble: Number.NaN, timeUnixNano: time }, { asDouble: 3, timeUnixNano: time }]
  const metrics = new MetricIngestService(signals, config)
  const answer = await metrics.ingest('p', { resourceMetrics: [{ scopeMetrics: [{ metrics: [{ name: 'queue.depth', gauge: { dataPoints } }] }] }] }, 'otlp_grpc')
  assert.equal(answer.partialSuccess?.rejectedDataPoints, '1')
  assert.match(String(answer.partialSuccess?.errorMessage), /^metric "queue.depth": value: .*NaN/)
  assert.deepEqual(queued.splice(0).map((r) => r.value), [3])
  assert.deepEqual(await metrics.ingest('p', { resourceMetrics: [{ scopeMetrics: [{ metrics: [{ gauge: { dataPoints: dataPoints.slice(1) } }] }] }] }, 'otlp_http'), { partialSuccess: { rejectedDataPoints: '1', errorMessage: 'metric "": metric: must not be empty' } })
  assert.deepEqual(queued.splice(0), [], 'nothing good, nothing sent')
})

test('a log record that is refused as an event is still a log, with a warning', async () => {
  const events = { ingest: async (_: string, body: any) => ({ rejected: body.events.filter((e: any) => e.timestamp < '2021').map((_: unknown, index: number) => ({ index, errors: ['timestamp: too old'] })) }) }
  const logs = new LogIngestService(signals, events as never, config)
  const send = (...logRecords: object[]) => logs.ingest('p', { resourceLogs: [{ scopeLogs: [{ logRecords }] }] }, 'otlp_http')
  const line = { timeUnixNano: time, body: { stringValue: 'hello' } }
  assert.deepEqual(await send(line, { ...line, eventName: 'paid' }), {})
  assert.deepEqual(await send(line, { ...line, eventName: 'paid', timeUnixNano: '1577836800000000000' }), { partialSuccess: { rejectedLogRecords: '0', errorMessage: 'stored as a log, but not as an event: timestamp: too old' } })
  assert.equal(queued.splice(0).length, 4)
  assert.deepEqual(await send(line, { ...line, traceId: 'abcd' }), { partialSuccess: { rejectedLogRecords: '1', errorMessage: 'log record of unknown_service: trace_id: must be 16 bytes' } })
  assert.equal(queued.splice(0).length, 1)
})
