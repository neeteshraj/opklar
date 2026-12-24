import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activity, marks, readRecording } from './replay.ts'

const custom = (timestamp: number, tag: string, payload: object) => ({ timestamp, type: 5, data: { tag, payload: payload as Record<string, string> } })
const click = (timestamp: number) => ({ timestamp, type: 3, data: { source: 2, type: 2 } })

test('a recording becomes breadcrumbs in order: pages, clicks, frustration, errors, failed requests', () => {
  const r = readRecording([
    {
      // Chunks and what they hold may arrive in any order, and be from when Opklar was called Oriel.
      events: [custom(4000, 'opklar.page', { href: 'https://shop.example/cart?step=2' }), { timestamp: 1000, type: 4, data: { href: 'https://shop.example/' } }, custom(1001, 'opklar.privacy', { text: 'all', block: '.card' }), custom(2000, 'oriel.click', { target: 'a.cart', text: 'Cart' }), custom(5001, 'opklar.click', { target: 'button.pay', text: 'Pay' }), custom(5500, 'opklar.console', { level: 'error', message: 'boom' }), custom(5600, 'opklar.console', { level: 'warn', message: 'slow' })],
      requests: [{ at: 5200, method: 'POST', url: 'https://shop.example/api/pay', status: 500, duration_ms: 9, trace_id: 't1' }, { at: 1200, method: 'GET', url: '/api/me', status: 200, duration_ms: 9 }],
      errors: [{ at: 5300, message: 'TypeError' }],
      frustrations: [{ at: 5000, kind: 'rage', target: 'button.pay', text: 'Pay', url: '' }],
    },
  ])
  assert.deepEqual(
    r.crumbs.map((c) => [c.kind, c.title, c.detail]),
    [
      ['page', 'Opened', '/'],
      ['click', 'Clicked “Cart”', 'a.cart'],
      ['page', 'Went to', '/cart?step=2'],
      ['rage', 'Rage clicks on “Pay”', 'button.pay'],
      ['request', 'POST 500', '/api/pay'],
      ['error', 'Error on the page', 'TypeError'],
      ['console', 'Console error', 'boom'],
    ],
  )
  assert.deepEqual(r.privacy, { masking: 'text', mask: '', block: '.card', console: '' })
  assert.equal(r.lines.length, 2)
  assert.equal(r.crumbs.find((c) => c.kind === 'request')?.trace_id, 't1')
})

test('an older recording: pages from its chunks, clicks from rrweb, and nothing claimed about its privacy', () => {
  const r = readRecording([
    { started_at: 1000, url: 'https://a.example/', events: [{ timestamp: 1000, type: 4, data: { href: 'https://a.example/' } }, click(1500)] },
    { started_at: 6000, url: 'https://a.example/next', events: [click(30_000)] },
  ])
  assert.deepEqual(r.crumbs.map((c) => [c.kind, c.detail]), [['page', '/'], ['click', ''], ['page', '/next'], ['click', '']])
  assert.equal(r.privacy, null)
  assert.deepEqual(r.idle, [{ from: 1500, to: 30_000 }])
})

test('marks: near ones share a slot and show the worst; activity grows slowly to ten', () => {
  const at = (n: number, kind: 'click' | 'error') => ({ at: n, kind, title: '', detail: '' })
  const m = marks([at(0, 'click'), at(1, 'error'), at(1000, 'click')], 0, 1000, 10)
  assert.deepEqual(m.map((x) => [x.kind, x.items.length]), [['error', 2], ['click', 1]])
  assert.equal(marks([at(5, 'click')], 5, 0).length, 1)
  assert.equal(activity({ clicks: 0, errors: 0, requests: 0 }), 0)
  assert.equal(activity({ clicks: 5000, errors: 0, requests: 0 }), 10)
})
