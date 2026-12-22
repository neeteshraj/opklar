import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeWindow, listed, type SilenceWindow, windowSchema } from './windows.ts'

const H = 3_600_000
const now = Date.UTC(2026, 11, 22, 12)
const at = (h: number) => new Date(now + h * H).toISOString()
const win = (id: string, from: number, to: number, services: string[] = []): SilenceWindow => ({ id, reason: id, starts_at: at(from), ends_at: at(to), services, created_by: 'a', created_at: at(-48), repeat: 'none', until: null })

test('a window silences rules about its services while it lasts; with no services, every rule', () => {
  const ws = [win('db move', -1, 2, ['orders']), win('later', 5, 6)]
  assert.equal(activeWindow(ws, new Set(['orders']), now)?.id, 'db move')
  assert.equal(activeWindow(ws, new Set(['search']), now), null)
  assert.equal(activeWindow(ws, new Set(['search']), now + 5.5 * H)?.id, 'later')
  assert.equal(activeWindow(ws, new Set(['orders']), now + 2 * H), null, 'over at its end')
  // Several at once: the one ending last.
  assert.equal(activeWindow([win('a', -1, 1), win('b', -1, 3)], new Set(), now)?.id, 'b')
})

test('listed: upcoming and active by start, then the last week of ended ones; older gone', () => {
  const ws = [win('ended', -30, -20), win('old', -400, -300), win('next', 3, 4), win('now', -1, 1)]
  assert.deepEqual(listed(ws, now).map((w) => w.id), ['now', 'next', 'ended'])
})

test('a window ends after it starts, and lasts at most 7 days', () => {
  assert.equal(windowSchema.safeParse({ reason: 'x', starts_at: at(1), ends_at: at(0) }).success, false)
  assert.equal(windowSchema.safeParse({ reason: 'x', starts_at: at(0), ends_at: at(7 * 24 + 1) }).success, false)
  assert.deepEqual(windowSchema.parse({ reason: 'x', starts_at: at(0), ends_at: at(2) }).services, [])
})

test('a weekly window silences each week while it lasts, and lists as its next occurrence', () => {
  const weekly: SilenceWindow = { ...win('patch night', -1, 1), repeat: 'weekly' }
  assert.equal(activeWindow([weekly], new Set(), now + 7 * 24 * H)?.id, 'patch night', 'a week on')
  assert.equal(activeWindow([weekly], new Set(), now + 3 * H), null, 'between them')
  const [shown] = listed([weekly], now + 3 * H)
  assert.equal(shown!.starts_at, at(7 * 24 - 1))
  assert.equal(windowSchema.safeParse({ reason: 'x', starts_at: at(0), ends_at: at(25), repeat: 'daily' }).success, false)
})
