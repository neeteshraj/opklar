import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heartbeatMissed } from './service.ts'
import { checkSchema } from './schema.ts'

const hourly = { interval_seconds: 3600, grace_seconds: 300 }
const t0 = Date.UTC(2026, 11, 22, 10, 0)
const min = 60_000

test('a heartbeat is missed after its interval and grace, then once per interval while silent', () => {
  assert.equal(heartbeatMissed(hourly, 0, 0, t0 + 10 * 3600_000), null, 'never pinged: waiting')
  assert.equal(heartbeatMissed(hourly, t0, t0, t0 + 64 * min), null, 'within the grace')
  assert.equal(heartbeatMissed(hourly, t0, t0, t0 + 65 * min), 'no ping since 2026-12-22 10:00 UTC')
  // Missed at 11:05: the next miss waits another interval and grace.
  assert.equal(heartbeatMissed(hourly, t0, t0 + 65 * min, t0 + 100 * min), null)
  assert.equal(heartbeatMissed(hourly, t0, t0 + 65 * min, t0 + 130 * min), 'no ping since 2026-12-22 10:00 UTC')
})

test('heartbeats: run on this server only, and may wait up to 30 days; probes at most an hour', () => {
  const beat = checkSchema.parse({ name: 'backup', url: 'heartbeat://backup', interval_seconds: 86_400, locations: ['server', 'frankfurt'] })
  assert.deepEqual(beat.locations, ['server'])
  assert.equal(checkSchema.safeParse({ name: 'site', url: 'https://example.com', interval_seconds: 86_400 }).success, false)
  assert.equal(checkSchema.safeParse({ name: 'backup', url: 'heartbeat://backup', interval_seconds: 31 * 86_400 }).success, false)
})
