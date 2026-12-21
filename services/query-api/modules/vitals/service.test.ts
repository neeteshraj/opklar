import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ratingOf } from './service.ts'

test("Google's thresholds, inclusive of good", () => {
  assert.equal(ratingOf('LCP', 2500), 'good')
  assert.equal(ratingOf('LCP', 2501), 'needs-improvement')
  assert.equal(ratingOf('LCP', 4001), 'poor')
  assert.equal(ratingOf('INP', 180), 'good')
  assert.equal(ratingOf('CLS', 0.12), 'needs-improvement')
  assert.equal(ratingOf('TTFB', 2000), 'poor')
  assert.equal(ratingOf('LCP', null), null)
  assert.equal(ratingOf('XYZ', 1), null)
})
