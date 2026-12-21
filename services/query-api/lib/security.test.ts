import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expired, SECURITY_DEFAULTS } from './security.ts'

test('a session ends when idle too long or past its lifetime', () => {
  const now = Date.parse('2026-01-10T12:00:00Z')
  const s = { ...SECURITY_DEFAULTS, idle_minutes: 30, session_hours: 12 }
  assert.equal(expired({ created_at: '2026-01-10T11:00:00Z', last_seen: '2026-01-10T11:50:00Z' }, now, s), false)
  assert.equal(expired({ created_at: '2026-01-10T11:00:00Z', last_seen: '2026-01-10T11:00:00Z' }, now, s), true)
  assert.equal(expired({ created_at: '2026-01-09T23:00:00Z', last_seen: '2026-01-10T11:59:00Z' }, now, s), true)
  assert.equal(expired({ created_at: '2026-01-10T11:00:00Z' }, now, { ...s, idle_minutes: null }), false)
})
