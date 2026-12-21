import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProbeResult } from '../../lib/probe.ts'
import { advance, toAnnounce } from './state.ts'

const NOW = Date.parse('2026-12-21T12:00:00Z')
const pass: ProbeResult = { ok: true, status: 200, duration_ms: 40, error: '', cert_expires_at: '2027-06-01T00:00:00Z' }
const fail: ProbeResult = { ok: false, status: 503, duration_ms: 12, error: 'status 503', cert_expires_at: null }
const spec = { failures: 2, cert_warn_days: 14 }

test('down only after enough failures in a row, and up again on the first pass', () => {
  let r = advance(null, pass, spec, NOW)
  assert.equal(r.state.status, 'up')
  assert.deepEqual(r.changes, [])
  r = advance(r.state, fail, spec, NOW + 60_000)
  assert.equal(r.state.status, 'up')
  assert.deepEqual(r.changes, [])
  r = advance(r.state, fail, spec, NOW + 120_000)
  assert.equal(r.state.status, 'down')
  assert.deepEqual(r.changes, ['down'])
  assert.equal(r.state.last_error, 'status 503')
  r = advance(r.state, fail, spec, NOW + 180_000)
  assert.deepEqual(r.changes, [], 'still down: no second page')
  r = advance(r.state, pass, spec, NOW + 240_000)
  assert.equal(r.state.status, 'up')
  assert.deepEqual(r.changes, ['up'])
  assert.equal(r.state.fails, 0)
})

test('a first check that fails does not announce a recovery later unless it was down', () => {
  let r = advance(null, fail, { ...spec, failures: 1 }, NOW)
  assert.deepEqual(r.changes, ['down'])
  r = advance(null, fail, spec, NOW)
  r = advance(r.state, pass, spec, NOW + 60_000)
  assert.deepEqual(r.changes, [])
})

test('certificate warning once, cleared after renewal', () => {
  const soon = { ...pass, cert_expires_at: new Date(NOW + 5 * 86_400_000).toISOString() }
  let r = advance(null, soon, spec, NOW)
  assert.deepEqual(r.changes, ['cert'])
  r = advance(r.state, soon, spec, NOW + 60_000)
  assert.deepEqual(r.changes, [])
  r = advance(r.state, pass, spec, NOW + 120_000)
  assert.deepEqual(r.changes, ['cert_ok'])
  assert.deepEqual(advance(null, soon, { ...spec, cert_warn_days: 0 }, NOW).changes, [])
})

test('planned maintenance holds a down, and announces it if it outlasts the window', () => {
  const down = advance(null, fail, { ...spec, failures: 1 }, NOW)
  let r = toAnnounce(down.state, down.changes, true)
  assert.deepEqual(r.send, [], 'held during maintenance')
  assert.equal(r.state.held, true)
  // Still down after the window: announced now.
  const still = advance(r.state, fail, spec, NOW + 60_000)
  r = toAnnounce(still.state, still.changes, false)
  assert.deepEqual(r.send, ['down'])
  assert.equal(r.state.held, false)
  // Recovered inside the window: nothing at all.
  const held = toAnnounce(down.state, down.changes, true).state
  const back = advance(held, pass, spec, NOW + 120_000)
  r = toAnnounce(back.state, back.changes, true)
  assert.deepEqual(r.send, [])
  assert.equal(r.state.held, false)
  // Outside maintenance, nothing changes.
  assert.deepEqual(toAnnounce(down.state, down.changes, false).send, ['down'])
})
