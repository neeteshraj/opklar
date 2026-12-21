import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dotsFor, zoneOf } from './health.ts'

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

test('dots: more and faster as traffic grows', () => {
  const trickle = dotsFor(0.0005)
  const steady = dotsFor(0.26)
  const busy = dotsFor(11)
  assert.ok(trickle.dots < steady.dots && steady.dots < busy.dots)
  assert.ok(trickle.seconds > steady.seconds && steady.seconds > busy.seconds)
  assert.equal(dotsFor(10_000).dots, 12)
})
