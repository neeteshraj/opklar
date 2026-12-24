import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isWhole, keptFor, PRESETS, presetsUpTo, resolveRange, stepsOf } from './time.ts'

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

test('the steps of a chart start where the server counts from; one that is cut off or still filling is not whole', () => {
  const at = (s: string) => Date.parse(`2026-12-23T${s}Z`)
  const range = { from: at('10:00:30'), to: at('10:05:00') }
  const steps = stepsOf(range, 60)
  assert.deepEqual(steps.map((t) => t * 1000), ['10:00:00', '10:01:00', '10:02:00', '10:03:00', '10:04:00'].map(at))
  assert.deepEqual(steps.map((t) => isWhole(t, 60, range, at('10:04:20'))), [false, true, true, true, false])
  assert.deepEqual(steps.map((t) => isWhole(t, 60, range, at('11:00:00'))), [false, true, true, true, true])
  // While a longer range loads, its steps are not counted out one by one.
  assert.ok(stepsOf({ from: 0, to: 365 * 86_400_000 }, 10).length <= 5000)
})

test('how long things are kept, in a sentence', () => {
  assert.equal(keptFor({ traces: 15, logs: 15, exceptions: 15, metrics: 30, events: null }), 'Traces, logs and exceptions are kept for 15 days, metrics for 30.')
  assert.equal(keptFor({ traces: 30, logs: 7, exceptions: 30, metrics: 30 }), 'Logs are kept for 7 days, traces, exceptions and metrics for 30.')
})
