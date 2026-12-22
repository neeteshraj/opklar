import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { exceptionsFromLogs, exceptionsFromReplay, exceptionsFromSpans, fingerprint, frames, normalizeMessage } from './exception.ts'
import type { LogRow } from './log.ts'
import { toReplayRow } from './replay.ts'
import type { SpanRow } from './span.ts'
import { MapCache } from './symbolicate.ts'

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

test("errors thrown in the page: one group across builds when their maps are there, by message when not", async () => {
  // One line of minified code, from src/cart.ts: column 1 names total(), column 14 is where it throws.
  const map = JSON.stringify({ version: 3, sources: ['webpack://shop/./src/cart.ts?1a2b'], names: ['total'], mappings: 'AAAAA,aAEE' })
  let reads = 0
  const cache = new MapCache(async (_project, _release, files) => {
    reads++
    return files.filter((f) => f !== 'app-old.js.map').map((file) => ({ file, map }))
  })
  const thrown = async (build: string, error: object, more = {}) => {
    const at = Date.now() - 5000
    const stack = `    at a (https://shop.test/assets/app-${build}.js:1:14)\n    at b (https://shop.test/assets/app-${build}.js:1:1)`
    const chunk = { session_id: 'session_1', chunk: 0, started_at: at, ended_at: at + 1000, url: 'https://shop.test/cart/9', user_id: 'ann', anonymous_id: 'dev', events: [], release: build, errors: [{ at: at + 10, message: 'Uncaught TypeError: no items in cart 7', type: 'TypeError', stack, page: 'https://shop.test/cart/:id', ...error }], ...more }
    const row = toReplayRow('p', gzipSync(JSON.stringify(chunk)), 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36')
    return (await exceptionsFromReplay(row, async (release, s) => (await cache.resolve('p', release, s)).frames))[0]
  }
  const one = (await thrown('aaa', {}))!
  assert.deepEqual([one.type, one.message, one.culprit, one.operation, one.service, one.source], ['TypeError', 'no items in cart 7', 'at total (src/cart.ts)', '/cart/:id', 'shop.test', 'page'])
  assert.deepEqual(one.attributes, { 'session.id': 'session_1', 'anonymous.id': 'dev', 'url.path': '/cart/:id', 'enduser.id': 'ann', 'browser.name': 'Chrome' })
  assert.equal(one.resource['service.version'], 'aaa')
  assert.equal((await thrown('bbb', { message: 'Uncaught TypeError: other words' }))!.fingerprint, one.fingerprint, 'another build, other words')
  assert.equal((await thrown('aaa', {}))!.span_id, one.span_id, 'processed again, it is the same occurrence')
  assert.equal(reads, 2, 'a map is read once')

  const plain = (await thrown('old', {}))!
  assert.equal(plain.culprit, 'at a (app-old.js)')
  assert.equal(plain.fingerprint, (await thrown('', { message: 'Uncaught TypeError: no items in cart 8', stack: '' }))!.fingerprint)
  assert.notEqual(plain.fingerprint, (await thrown('old', { message: 'Uncaught TypeError: x is null' }))!.fingerprint)
  // From a script before this one, or with the message hidden by strict masking.
  assert.deepEqual([(await thrown('', { type: undefined, stack: undefined, message: 'RangeError (message hidden)' }))!].map((e) => [e.type, e.message]), [['RangeError', '(message hidden)']])
  assert.equal((await thrown('', {}, { service: 'shop-web' }))!.service, 'shop-web')
  assert.equal(await thrown('', { stack: '    at x (chrome-extension://abc/inject.js:1:1)' }), undefined, "an extension's failure is not the page's")
})
