import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chiSquaredTail, compare, sampleRatio } from './stats.ts'

const near = (actual: number, expected: number, tolerance = 1e-4) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not close to ${expected}`)

test('chi-squared tail matches published critical values', () => {
  for (const [x, df] of [[3.8415, 1], [5.9915, 2], [7.8147, 3], [9.4877, 4], [11.0705, 5], [12.5916, 6]] as const) {
    near(chiSquaredTail(x, df), 0.05)
  }
  assert.equal(chiSquaredTail(0, 1), 1)
})

test('compare: 10% vs 13% on 1000 each', () => {
  const r = compare({ visitors: 1000, conversions: 100 }, { visitors: 1000, conversions: 130 })!
  near(r.relative_lift!, 0.3)
  near(r.p_value, 0.0355, 5e-4) // z = 0.03 / sqrt(0.115 * 0.885 * 2 / 1000) = 2.1028
  assert.ok(r.significant && r.confidence_interval_95[0] > 0)
})

test('compare handles empty and degenerate arms', () => {
  assert.equal(compare({ visitors: 0, conversions: 0 }, { visitors: 5, conversions: 1 }), null)
  const same = compare({ visitors: 5, conversions: 0 }, { visitors: 5, conversions: 0 })!
  assert.equal(same.p_value, 1)
  assert.equal(same.relative_lift, null)
})

test('sample ratio: flags 52/48 at scale, respects configured weights', () => {
  const seen = new Map([['a', 52_000], ['b', 48_000]])
  assert.equal(sampleRatio(seen, new Map([['a', 1], ['b', 1]])).mismatch, true)
  assert.equal(sampleRatio(seen, new Map([['a', 52], ['b', 48]])).mismatch, false)
  assert.equal(sampleRatio(new Map([['a', 52], ['b', 48]]), new Map([['a', 1], ['b', 1]])).mismatch, false)
  // An arm that received no traffic at all is the worst mismatch, not a missing row.
  assert.equal(sampleRatio(new Map([['a', 1000]]), new Map([['a', 1], ['b', 1]])).mismatch, true)
})
