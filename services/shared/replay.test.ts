import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { toReplayRow } from './replay.ts'

const chunk = (o: object = {}) => ({
  session_id: 's_1234567890',
  chunk: 0,
  started_at: Date.parse('2026-12-21T10:00:00Z'),
  ended_at: Date.parse('2026-12-21T10:00:05Z'),
  url: 'https://shop.example/cart',
  user_id: 'u42',
  events: [{ type: 4, data: {} }, { type: 2, data: {} }],
  requests: [{ at: 1, method: 'POST', url: '/api/pay', status: 500, duration_ms: 120, trace_id: '0af7651916cd43dd8448eb211c80319c' }, { at: 2, method: 'GET', url: '/api/cart', status: 200, duration_ms: 20, trace_id: '0af7651916cd43dd8448eb211c80319c' }],
  errors: [{ at: 3, message: 'TypeError: x is undefined' }],
  clicks: 3,
  frustrations: [{ at: Date.parse('2026-12-21T10:00:02Z'), kind: 'rage', target: 'form#pay > button.primary', text: 'Pay', url: 'https://shop.example/cart' }, { at: Date.parse('2026-12-21T10:00:04Z'), kind: 'dead', target: 'div.promo', url: 'https://shop.example/cart' }],
  ...o,
})

test('a chunk becomes a row: counts, unique trace ids, the body kept as sent', () => {
  const gz = gzipSync(JSON.stringify(chunk()))
  const r = toReplayRow('p', gz, 'Mozilla/5.0')
  assert.equal(r.session_id, 's_1234567890')
  assert.equal(r.started_at, '2026-12-21 10:00:00.000')
  assert.deepEqual([r.clicks, r.errors, r.requests], [3, 1, 2])
  assert.deepEqual(r.traces, ['0af7651916cd43dd8448eb211c80319c'])
  assert.deepEqual([r.rage_clicks, r.dead_clicks], [1, 1])
  assert.deepEqual(r.frust_target, ['form#pay > button.primary', 'div.promo'])
  assert.deepEqual(r.frust_text, ['Pay', ''])
  assert.equal(r.frust_at[0], '2026-12-21 10:00:02.000')
  assert.deepEqual([r.error_message, r.error_at], [['TypeError: x is undefined'], ['1970-01-01 00:00:00.003']])
  // A page failing in a loop: all counted, a few kept, each cut short.
  const loop = toReplayRow('p', gzipSync(JSON.stringify(chunk({ errors: Array.from({ length: 900 }, () => ({ at: 3, message: 'x'.repeat(2000) })) }))), '')
  assert.deepEqual([loop.errors, loop.error_message.length, loop.error_at.length, loop.error_message[0]!.length], [900, 50, 50, 300])
  assert.equal(Buffer.from(r.payload, 'base64').equals(gz), true)
})

test('refused: not gzip, too large, bad session id, a clock in the future', () => {
  assert.throws(() => toReplayRow('p', Buffer.from('{}'), ''), /gzipped JSON/)
  assert.throws(() => toReplayRow('p', Buffer.alloc(600 * 1024), ''), /at most/)
  assert.throws(() => toReplayRow('p', gzipSync(JSON.stringify(chunk({ session_id: 'x' }))), ''))
  const future = toReplayRow('p', gzipSync(JSON.stringify(chunk({ started_at: Date.now() + 86_400_000, ended_at: Date.now() + 86_400_000 }))), '')
  assert.ok(Date.parse(`${future.started_at}Z`) <= Date.now())
})

test('a small upload that unpacks to something enormous is refused', () => {
  const bomb = gzipSync(Buffer.alloc(40 * 1024 * 1024, 32))
  assert.ok(bomb.length < 100 * 1024)
  assert.throws(() => toReplayRow('p', bomb, ''), /16 MB/)
})
