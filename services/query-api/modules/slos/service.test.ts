import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summarise } from './service.ts'

const spec = { name: 'checkout', description: '', service: 'checkout', kind: 'availability' as const, objective: 0.99, window_days: 30 }
const now = Date.UTC(2026, 0, 31)
const hour = 3_600_000

test('budget left is the share of allowed failures not yet spent', () => {
  // 10,000 requests, 1% may fail (100); 25 failed: a quarter spent.
  const s = summarise(spec, [{ t: now - 10 * hour, total: 6000, good: 5990 }, { t: now - 5 * hour, total: 4000, good: 3985 }], [], now)
  assert.equal(s.sli, 0.9975)
  assert.equal(s.remaining!.toFixed(6), '0.750000')
  assert.equal(s.status, 'healthy')
  // Ten of the hundred went first, and the line ends where the figure does.
  assert.deepEqual(s.budget.map(([, r]) => Math.round(r * 1000) / 1000), [0.9, 0.75])
})

test('burning fast needs both the last hour and the last six hours over their thresholds', () => {
  const window = [{ t: now - 2 * hour, total: 100_000, good: 99_950 }]
  // Last hour 20% failing (burn 20), the six hours 10% (burn 10): page.
  const fast = summarise(spec, window, [{ t: now - 5 * hour, total: 200, good: 190 }, { t: now - 30 * 60_000, total: 100, good: 80 }], now)
  assert.equal(fast.status, 'burning fast')
  // A short spike with a quiet six hours: not yet.
  const spike = summarise(spec, window, [{ t: now - 5 * hour, total: 10_000, good: 9_999 }, { t: now - 30 * 60_000, total: 100, good: 80 }], now)
  assert.equal(spike.status, 'healthy')
})

test('no requests is no data, and overspending is a breach', () => {
  assert.equal(summarise(spec, [], [], now).status, 'no data')
  assert.equal(summarise(spec, [{ t: now - hour, total: 100, good: 90 }], [], now).status, 'breached')
})
