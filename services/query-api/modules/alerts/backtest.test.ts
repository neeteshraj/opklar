import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backtest, type Point } from './backtest.ts'

// One point a minute for 3 hours from 0; spikes of 2 minutes at 30m and 90m, a 40-minute rise from 120m.
const T0 = 1_700_000_000
const series: Point[] = Array.from({ length: 180 }, (_, m) => [T0 + m * 60, (m >= 30 && m < 32) || (m >= 90 && m < 92) ? 0.3 : m >= 120 && m < 160 ? 0.2 : 0.01])
const range = [T0 * 1000, (T0 + 180 * 60) * 1000] as const

test('a short window catches every spike; averaging over a longer one keeps only the sustained rise', () => {
  const twitchy = backtest([series], { reduce: 'max', window_minutes: 1, op: 'above', threshold: 0.1 }, ...range, 60)
  assert.deepEqual([twitchy.firings, twitchy.short], [3, 2])
  const calm = backtest([series], { reduce: 'avg', window_minutes: 15, op: 'above', threshold: 0.1 }, ...range, 60)
  assert.deepEqual([calm.firings, calm.short], [1, 0])
  // The rise: averaged over 15 minutes, it crosses 0.1 a while after it starts, and clears a while after it ends.
  assert.ok(calm.spans[0]!.from > (T0 + 120 * 60) * 1000 && calm.spans[0]!.to! > (T0 + 160 * 60) * 1000)
  assert.ok(calm.firing_share > 0.2 && calm.firing_share < 0.25)
})

test('below, any series breaching, still firing at the end, gaps ignored', () => {
  const low: Point[] = Array.from({ length: 60 }, (_, m) => [T0 + m * 60, m >= 50 ? 0 : m % 7 === 0 ? null : 5])
  const quiet: Point[] = Array.from({ length: 60 }, (_, m) => [T0 + m * 60, 5])
  const r = backtest([quiet, low], { reduce: 'last', window_minutes: 1, op: 'below', threshold: 1 }, T0 * 1000, (T0 + 60 * 60) * 1000, 60)
  assert.equal(r.firings, 1)
  assert.equal(r.spans[0]!.to, null)
  assert.equal(r.short, 0)
})
