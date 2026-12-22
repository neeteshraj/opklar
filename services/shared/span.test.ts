import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hexId, nanosOf, nanoTime, spanSchema, toSpanRows } from './span.ts'

const traceHex = '5b8efff798038103d269b633813fc60c'
const spanHex = 'eee19b7ec3c1b174'
const b64 = (hex: string) => Buffer.from(hex, 'hex').toString('base64')

test('ids: hex (OTLP/JSON) and base64 (protobuf) give the same lower-case hex; zeros mean absent', () => {
  assert.equal(hexId(traceHex.toUpperCase(), 16), traceHex)
  assert.equal(hexId(b64(traceHex), 16), traceHex)
  assert.equal(hexId(b64(spanHex), 8), spanHex)
  assert.equal(hexId(b64('0000000000000000'), 8), '')
  assert.equal(hexId(undefined, 8), '')
})

test('nanosecond timestamps survive exactly', () => {
  assert.equal(nanoTime(1797800000123456789n), '2026-12-20 20:53:20.123456789')
})

test('a time that is no time (unset, or past what the table holds) counts as not given', () => {
  // Go's time.Time{}.UnixNano(), sent in OTLP's unsigned field.
  assert.deepEqual([undefined, 0, '-5', '11651379494838206464'].map(nanosOf), [0n, 0n, 0n, 0n])
  assert.equal(nanosOf('1797800000123456789'), 1797800000123456789n)
})

test('maps OTLP spans, keeps every attribute as text, rejects spans without ids', () => {
  const start = 1797800000000000000n
  const { rows, rejected } = toSpanRows('p', {
    resourceSpans: [{
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'checkout' } }, { key: 'k8s.pod.name', value: { stringValue: 'pod-1' } }] },
      scopeSpans: [{
        scope: { name: 'http' },
        spans: [
          {
            traceId: b64(traceHex), spanId: b64(spanHex), parentSpanId: '', name: 'POST /pay', kind: 2,
            startTimeUnixNano: String(start), endTimeUnixNano: String(start + 42_000_000n),
            attributes: [{ key: 'http.response.status_code', value: { intValue: '500' } }, { key: 'retry', value: { boolValue: true } }],
            status: { code: 2, message: 'card declined' },
            events: [{ name: 'exception', timeUnixNano: String(start + 1n), attributes: [{ key: 'exception.type', value: { stringValue: 'CardError' } }] }],
          },
          { traceId: traceHex, spanId: spanHex, kind: 'SPAN_KIND_CLIENT', startTimeUnixNano: String(start), status: { code: 'STATUS_CODE_OK' } },
          { spanId: spanHex, startTimeUnixNano: String(start) },
        ],
      }],
    }],
  })
  assert.equal(rejected.length, 1)
  const [server, client] = rows
  assert.deepEqual(
    [server!.service, server!.kind, server!.duration_ns, server!.status_code, server!.parent_span_id],
    ['checkout', 'server', 42_000_000, 2, ''],
  )
  assert.deepEqual(server!.attributes, { 'http.response.status_code': '500', retry: 'true', 'otel.scope.name': 'http' })
  assert.equal(server!.resource['k8s.pod.name'], 'pod-1')
  assert.equal(JSON.parse(server!.events[0]!.attributes)['exception.type'], 'CardError')
  assert.deepEqual([client!.kind, client!.status_code, client!.duration_ns], ['client', 1, 0])
  for (const r of rows) assert.ok(spanSchema.safeParse(r).success)
})
