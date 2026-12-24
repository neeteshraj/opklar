import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gapFor, zoneOf } from './health.ts'

test('zones: errors and latency, with limits fit for the kind of node', () => {
  assert.equal(zoneOf('service', { errorRate: 0, p95: 120 }).zone, 'ok')
  assert.equal(zoneOf('service', { errorRate: 0.02, p95: 120 }).zone, 'warn')
  assert.equal(zoneOf('service', { errorRate: 0.08, p95: 120 }).zone, 'bad')
  assert.equal(zoneOf('database', { errorRate: 0, p95: 412 }).zone, 'warn')
  assert.equal(zoneOf('service', { errorRate: 0, p95: 412 }).zone, 'ok')
  assert.equal(zoneOf('cache', { errorRate: 0, p95: 150 }).zone, 'bad')
  // The worse of the two wins, and both are explained.
  const both = zoneOf('database', { errorRate: 0.02, p95: 900 })
  assert.deepEqual([both.zone, both.reasons.length], ['bad', 2])
  assert.equal(zoneOf('queue', { errorRate: 0, p95: 60_000 }).zone, 'ok')
})

test('dots: closer together as traffic grows', () => {
  assert.deepEqual([0, 0.0005, 1 / 60, 10 / 60, 100 / 60, 11, 10_000].map(gapFor), [96, 96, 96, 48, 24, 12, 12])
})
