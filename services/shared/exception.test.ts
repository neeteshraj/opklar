import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exceptionsFromLogs, exceptionsFromSpans, fingerprint, frames, normalizeMessage } from './exception.ts'
import type { LogRow } from './log.ts'
import type { SpanRow } from './span.ts'

const node = (dir: string, line: number) => `CardDeclinedError: card_declined: insufficient_funds
    at charge (file://${dir}/src/payment.ts:${line}:11)
    at async handle (${dir}/node_modules/fastify/lib/route.js:${line + 40}:5)
    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)`

test('frames drop line numbers, deploy directories and runtime internals', () => {
  assert.deepEqual(frames(node('/srv/releases/41', 18)), ['at charge (src/payment.ts)', 'at async handle (node_modules/fastify/lib/route.js)'])
  assert.deepEqual(
    frames(`Traceback (most recent call last):
  File "/app/venv/lib/python3.13/site-packages/flask/app.py", line 917, in full_dispatch_request
  File "/app/shop/views.py", line 42, in checkout
ValueError: bad cart 123`),
    ['File "flask/app.py", in full_dispatch_request', 'File "shop/views.py", in checkout'],
  )
  assert.deepEqual(
    frames(`java.lang.IllegalStateException: closed
\tat com.shop.Pool.borrow(Pool.java:88)
\tat com.shop.Checkout.run(Checkout.java:31)`),
    ['at com.shop.Pool.borrow(Pool.java)', 'at com.shop.Checkout.run(Checkout.java)'],
  )
  assert.deepEqual(frames('goroutine 1 [running]:\nmain.handler(0xc000010000)\n\t/build/app/main.go:42 +0x1d'), ['main.handler()', 'app/main.go'])
  assert.deepEqual(frames("app/models/order.rb:12:in `charge'"), ["models/order.rb:in `charge'"])
})

test('one bug is one group, across deploys, line moves and varying messages; another bug is not', () => {
  const a = fingerprint('payment', 'CardDeclinedError', 'card_declined: insufficient_funds', node('/srv/releases/41', 18))
  assert.equal(a, fingerprint('payment', 'CardDeclinedError', 'card_declined: expired_card', node('/srv/releases/42', 25)))
  assert.notEqual(a, fingerprint('checkout', 'CardDeclinedError', 'x', node('/srv/releases/41', 18)))
  assert.notEqual(a, fingerprint('payment', 'TimeoutError', 'x', node('/srv/releases/41', 18)))
  // Without a stack, the message decides, with its variable parts taken out.
  assert.equal(normalizeMessage('order 4512 for user@x.com failed: "abc" at 10.0.0.1:5432 id 3f2a9c1e-1d2b-4c3d-8e9f-0a1b2c3d4e5f'), 'order <n> for <email> failed: <str> at <ip> id <uuid>')
  assert.equal(fingerprint('s', 'E', 'timeout after 2001ms on lock 17', ''), fingerprint('s', 'E', 'timeout after 2500ms on lock 3', ''))
  assert.notEqual(fingerprint('s', 'E', 'timeout on lock', ''), fingerprint('s', 'E', 'connection refused', ''))
})

test('exceptions come from span events and from logs outside any span', () => {
  const span = {
    project_id: 'p', trace_id: 'a'.repeat(32), span_id: 'b'.repeat(16), parent_span_id: '', timestamp: '2026-12-20 10:00:00.000000000', duration_ns: 1,
    name: 'POST /charge', kind: 'server', service: 'payment', status_code: 2, status_message: '', attributes: { 'http.route': '/charge', secret: 'x' }, resource: { 'service.version': '1.2' }, links: [],
    events: [
      { timestamp: '2026-12-20 10:00:00.000000001', name: 'exception', attributes: JSON.stringify({ 'exception.type': 'CardDeclinedError', 'exception.message': 'declined', 'exception.stacktrace': node('/srv', 1) }) },
      { timestamp: '2026-12-20 10:00:00.000000002', name: 'retry', attributes: '{}' },
    ],
  } satisfies SpanRow
  const [ex, ...rest] = exceptionsFromSpans([span])
  assert.equal(rest.length, 0)
  assert.deepEqual([ex!.type, ex!.culprit, ex!.operation, ex!.source, ex!.attributes], ['CardDeclinedError', 'at charge (src/payment.ts)', 'POST /charge', 'span', { 'http.route': '/charge' }])

  const log = (span_id: string, attributes: Record<string, string>): LogRow => ({
    project_id: 'p', id: 'c'.repeat(16), timestamp: '2026-12-20 10:00:00.000000000', observed_timestamp: '2026-12-20 10:00:00.000000000', trace_id: '', span_id, level: 'error',
    severity_number: 17, severity_text: 'ERROR', service: 'worker', body: 'job 42 failed', event_name: '', attributes, resource: {}, scope: 'jobs',
  })
  const fromLogs = exceptionsFromLogs([log('', { 'exception.type': 'JobError' }), log('d'.repeat(16), { 'exception.type': 'JobError' }), log('', {})])
  assert.deepEqual(fromLogs.map((e) => [e.type, e.message, e.source]), [['JobError', 'job 42 failed', 'log']])
})
