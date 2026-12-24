import assert from 'node:assert/strict'
import { test } from 'node:test'
import { badOf, folded, type Item, type Kind, visitsOf } from './people-visits.ts'

const item = (minute: number, kind: Kind, more: Partial<Item> = {}): Item => ({ kind, at: new Date(Date.UTC(2026, 11, 23, 12, minute)).toISOString(), title: '', detail: '', service: '', trace_id: '', span_id: '', level: '', status: 0, duration_ms: 0, fingerprint: '', failed: false, ...more })
const minutes = (items: Item[]) => items.map((i) => new Date(i.at).getUTCMinutes())

test('a pause of more than half an hour begins another visit; the latest visit is first, and each runs forward', () => {
  const items = [item(59, 'event'), item(50, 'request'), item(20, 'event'), item(19, 'event')]
  assert.deepEqual(visitsOf(items).map(minutes), [[19, 20, 50, 59]])
  assert.deepEqual(visitsOf([item(59, 'event'), item(28, 'event')]).map(minutes), [[59], [28]])
  assert.deepEqual(visitsOf([]), [])
})

test('red is broken, amber worth a look', () => {
  const tone = (kind: Kind, more?: Partial<Item>) => badOf(item(0, kind, more))
  assert.deepEqual([tone('request', { status: 502 }), tone('request', { failed: true }), tone('click', { title: 'Rage clicks on “Pay”' }), tone('exception', { failed: true })], ['red', 'red', 'red', 'red'])
  assert.deepEqual([tone('request', { status: 404 }), tone('click', { title: 'Dead click on “Pay”' }), tone('log', { level: 'warn' })], ['amber', 'amber', 'amber'])
  // A call that is not HTTP has no status.
  assert.deepEqual([tone('request'), tone('request', { status: 200 }), tone('log', { level: 'info' }), tone('event')], [undefined, undefined, undefined, undefined])
})

test('quiet requests and lines in a row are one; what someone did and what failed ends the row', () => {
  const [a, b, c, bad, d, e, did] = [item(0, 'request'), item(1, 'log'), item(2, 'request'), item(3, 'request', { status: 500 }), item(4, 'request'), item(5, 'request'), item(6, 'event')]
  assert.deepEqual(folded([a, b, c, bad, d, e, did]), [[a, b, c], bad, d, e, did])
  assert.deepEqual(folded([did, a, b, c]), [did, [a, b, c]])
})
