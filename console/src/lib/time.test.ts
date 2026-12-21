import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PRESETS, presetsUpTo, resolveRange } from './time.ts'

test('a range longer than the page serves shrinks to its longest, and the picker offers no more', () => {
  const r = resolveRange({ range: '7d' }, '1h', '24h')
  assert.equal(r.preset, '24h')
  assert.equal(r.to - r.from, PRESETS['24h'].ms)
  assert.equal(resolveRange({ range: '6h' }, '1h', '24h').preset, '6h')
  const custom = resolveRange({ from: '2026-01-01T00:00:00Z', to: '2026-01-10T00:00:00Z' }, '1h', '24h')
  assert.equal(custom.to - custom.from, PRESETS['24h'].ms)
  assert.deepEqual(presetsUpTo('24h'), ['5m', '15m', '1h', '6h', '24h'])
})

test('live mode: the window ends at the latest tick and keeps its length', () => {
  const tick = Date.parse('2026-12-21T10:00:07.400Z')
  const r = resolveRange({ range: '1h' }, '1h', '30d', tick)
  assert.equal(r.to, Date.parse('2026-12-21T10:00:08.000Z'))
  assert.equal(r.to - r.from, PRESETS['1h'].ms)
})
