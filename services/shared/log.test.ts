import assert from 'node:assert/strict'
import { test } from 'node:test'
import { levelOf, logSchema, toLogRows } from './log.ts'

test('severity: numbers in bands of four, text as the fallback', () => {
  assert.deepEqual([1, 4, 5, 9, 12, 13, 17, 21, 24].map((n) => levelOf(n, '')), ['trace', 'trace', 'debug', 'info', 'info', 'warn', 'error', 'fatal', 'fatal'])
  assert.deepEqual(['WARNING', 'err', 'Critical', 'nope'].map((t) => levelOf(0, t)), ['warn', 'error', 'fatal', 'unknown'])
  const named = (n: string) => toLogRows('p', { resourceLogs: [{ scopeLogs: [{ logRecords: [{ severityNumber: n }] }] }] })[0]!
  assert.deepEqual(['SEVERITY_NUMBER_WARN2', 'SEVERITY_NUMBER_FATAL', '17'].map((n) => [named(n).severity_number, named(n).level]), [[14, 'warn'], [21, 'fatal'], [17, 'error']])
})

test('every record becomes a row: trace context kept, bodies made text, content ids stable', () => {
  const now = 1797800000000000000n
  const request = {
    resourceLogs: [{
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'checkout' } }] },
      scopeLogs: [{
        scope: { name: 'logger' },
        logRecords: [
          {
            timeUnixNano: String(now), severityNumber: 17, severityText: 'ERROR',
            body: { stringValue: 'charge failed: card declined' },
            traceId: Buffer.from('5b8efff798038103d269b633813fc60c', 'hex').toString('base64'),
            spanId: 'eee19b7ec3c1b174',
            attributes: [{ key: 'order.id', value: { intValue: '42' } }],
          },
          { severityNumber: 'SEVERITY_NUMBER_INFO', body: { kvlistValue: { values: [{ key: 'msg', value: { stringValue: 'hi' } }] } } },
        ],
      }],
    }],
  }
  const [error, info] = toLogRows('p', request, now)
  assert.deepEqual([error!.level, error!.trace_id, error!.span_id, error!.service], ['error', '5b8efff798038103d269b633813fc60c', 'eee19b7ec3c1b174', 'checkout'])
  assert.equal(error!.attributes['order.id'], '42')
  assert.deepEqual([info!.level, info!.body, info!.timestamp, info!.trace_id], ['info', '{"msg":"hi"}', '2026-12-20 20:53:20.000000000', ''])
  for (const r of [error!, info!]) assert.ok(logSchema.safeParse(r).success)
  // A resent request gets the same ids, whenever it arrives, for records that carry a time (SDKs always set
  // one). A record with none takes its arrival time, so its id differs: leaving time out would merge
  // genuinely repeated messages instead.
  const resent = toLogRows('p', structuredClone(request), now + 5n)
  assert.equal(resent[0]!.id, error!.id)
  assert.notEqual(resent[1]!.id, info!.id)
})

test('records with no service.name: Kubernetes events go under kubernetes, anything else under unknown_service', () => {
  const record = (attributes: { key: string; value: { stringValue: string } }[]) => ({ resourceLogs: [{ scopeLogs: [{ logRecords: [{ body: { stringValue: 'x' }, attributes }] }] }] })
  const [event] = toLogRows('p', record([{ key: 'k8s.event.reason', value: { stringValue: 'BackOff' } }]))
  const [plain] = toLogRows('p', record([]))
  assert.deepEqual([event!.service, plain!.service], ['kubernetes', 'unknown_service'])
})

test("a record whose time is Go's empty time takes its observed time", () => {
  const record = { timeUnixNano: '11651379494838206464', observedTimeUnixNano: '1797800000000000000', body: { stringValue: 'audit' } }
  const [row] = toLogRows('p', { resourceLogs: [{ scopeLogs: [{ logRecords: [record] }] }] })
  assert.equal(row!.timestamp, '2026-12-20 20:53:20.000000000')
})
