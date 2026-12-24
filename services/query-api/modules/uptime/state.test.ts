import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProbeResult } from '../../lib/probe.ts'
import { advance, toAnnounce, unseen } from './state.ts'

const NOW = Date.parse('2026-12-21T12:00:00Z')
const pass: ProbeResult = { ok: true, status: 200, duration_ms: 40, error: '', cert_expires_at: '2027-06-01T00:00:00Z' }
const fail: ProbeResult = { ok: false, status: 503, duration_ms: 12, error: 'status 503', cert_expires_at: null }
const spec = { failures: 2, cert_warn_days: 14 }

test('down only after enough failures in a row, and up again on the first pass', () => {
  let r = advance(null, 'server', pass, spec, NOW)
  assert.equal(r.state.status, 'up')
  assert.deepEqual(r.changes, [])
  r = advance(r.state, 'server', fail, spec, NOW + 60_000)
  assert.equal(r.state.status, 'up')
  assert.deepEqual(r.changes, [])
  r = advance(r.state, 'server', fail, spec, NOW + 120_000)
  assert.equal(r.state.status, 'down')
  assert.deepEqual(r.changes, ['down'])
  assert.equal(r.state.last_error, 'status 503')
  r = advance(r.state, 'server', fail, spec, NOW + 180_000)
  assert.deepEqual(r.changes, [], 'still down: no second page')
  r = advance(r.state, 'server', pass, spec, NOW + 240_000)
  assert.equal(r.state.status, 'up')
  assert.deepEqual(r.changes, ['up'])
  assert.equal(r.state.fails, 0)
})

test('a first check that fails does not announce a recovery later unless it was down', () => {
  let r = advance(null, 'server', fail, { ...spec, failures: 1 }, NOW)
  assert.deepEqual(r.changes, ['down'])
  r = advance(null, 'server', fail, spec, NOW)
  r = advance(r.state, 'server', pass, spec, NOW + 60_000)
  assert.deepEqual(r.changes, [])
})

test('certificate warning once, cleared after renewal', () => {
  const soon = { ...pass, cert_expires_at: new Date(NOW + 5 * 86_400_000).toISOString() }
  let r = advance(null, 'server', soon, spec, NOW)
  assert.deepEqual(r.changes, ['cert'])
  r = advance(r.state, 'server', soon, spec, NOW + 60_000)
  assert.deepEqual(r.changes, [])
  r = advance(r.state, 'server', pass, spec, NOW + 120_000)
  assert.deepEqual(r.changes, ['cert_ok'])
  assert.deepEqual(advance(null, 'server', soon, { ...spec, cert_warn_days: 0 }, NOW).changes, [])
})

test('planned maintenance holds a down, and announces it if it outlasts the window', () => {
  const down = advance(null, 'server', fail, { ...spec, failures: 1 }, NOW)
  let r = toAnnounce(down.state, down.changes, true)
  assert.deepEqual(r.send, [], 'held during maintenance')
  assert.equal(r.state.held, true)
  // Still down after the window: announced now.
  const still = advance(r.state, 'server', fail, spec, NOW + 60_000)
  r = toAnnounce(still.state, still.changes, false)
  assert.deepEqual(r.send, ['down'])
  assert.equal(r.state.held, false)
  // Recovered inside the window: nothing at all.
  const held = toAnnounce(down.state, down.changes, true).state
  const back = advance(held, 'server', pass, spec, NOW + 120_000)
  r = toAnnounce(back.state, back.changes, true)
  assert.deepEqual(r.send, [])
  assert.equal(r.state.held, false)
  // Outside maintenance, nothing changes.
  assert.deepEqual(toAnnounce(down.state, down.changes, false).send, ['down'])
})

test('more than one location: down on a majority, not on one location alone', () => {
  const two = { ...spec, failures: 1, quorum: 'majority' as const, interval_seconds: 60 }
  let r = advance(null, 'server', pass, two, NOW)
  r = advance(r.state, 'eu', pass, two, NOW + 1000)
  r = advance(r.state, 'eu', fail, two, NOW + 60_000)
  assert.equal(r.state.status, 'up', 'one of two failing is not a majority')
  assert.deepEqual(r.changes, [])
  r = advance(r.state, 'server', fail, two, NOW + 61_000)
  assert.equal(r.state.status, 'down')
  assert.deepEqual(r.changes, ['down'])
  r = advance(r.state, 'server', pass, two, NOW + 120_000)
  assert.equal(r.state.status, 'up', 'no longer a majority')
  assert.deepEqual(r.changes, ['up'])
  // With any, one location is enough.
  let a = advance(null, 'server', pass, { ...two, quorum: 'any' }, NOW)
  a = advance(a.state, 'eu', fail, { ...two, quorum: 'any' }, NOW + 1000)
  assert.equal(a.state.status, 'down')
})

test('a location that stops reporting drops out of the count', () => {
  const two = { ...spec, failures: 1, quorum: 'all' as const, interval_seconds: 60 }
  let r = advance(null, 'eu', fail, two, NOW)
  r = advance(r.state, 'server', pass, two, NOW + 1000)
  assert.equal(r.state.status, 'up', 'all must fail, and server passes')
  // eu goes quiet for longer than three intervals; server now fails alone and is all that is active.
  r = advance(r.state, 'server', fail, two, NOW + 5 * 60_000)
  assert.equal(r.state.status, 'down')
  assert.deepEqual(Object.keys(r.state.locations!).sort(), ['eu', 'server'])
})

test('states from before locations carry their count over', () => {
  const old = { status: 'up' as const, since: '2026-12-21T11:00:00.000Z', fails: 1, last_at: '2026-12-21T11:59:00.000Z' }
  const r = advance(old, 'server', fail, spec, NOW)
  assert.equal(r.state.status, 'down', 'second failure in a row')
  assert.equal(r.state.locations?.server?.fails, 2)
})

test('a check nobody looks at any more: noticed once its places had the time to report, and told again when one does', () => {
  const up = advance(null, 'eu', pass, spec, NOW).state
  const quiet = (minutes: number, listening = 0) => unseen(up, 60, listening, NOW + minutes * 60_000)
  assert.deepEqual([quiet(4), quiet(4.1), quiet(4.1, NOW + 60_000), quiet(5.1, NOW + 60_000)], [false, true, false, true], 'three rounds and a minute, from when they could report')
  assert.equal(unseen({ ...up, status: 'down' }, 60, 0, NOW + 86_400_000), false, 'one that is down has been told')
  const silent = { ...up, silent: true }
  assert.equal(unseen(silent, 60, 0, NOW + 86_400_000), false, 'once')
  const back = advance(silent, 'eu', pass, spec, NOW + 3600_000)
  assert.deepEqual([back.changes, back.state.silent, back.state.status], [['seen'], false, 'up'])
  assert.deepEqual(advance(silent, 'eu', fail, { ...spec, failures: 1 }, NOW + 3600_000).changes, ['seen', 'down'])
})
