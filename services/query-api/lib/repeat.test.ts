import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitsItsPeriod, occurrence } from './repeat.ts'

const tue = '2026-12-22T02:00:00.000Z' // a Tuesday, 02:00 UTC
const w = { starts_at: tue, ends_at: '2026-12-22T04:00:00.000Z', repeat: 'weekly' as const, until: null }
const at = (iso: string) => Date.parse(iso)

test('a weekly window: the one under way, else the next; the first one before it starts', () => {
  assert.deepEqual(occurrence(w, at('2026-12-20T00:00:00Z')), { starts_at: tue, ends_at: '2026-12-22T04:00:00.000Z' })
  assert.equal(occurrence(w, at('2026-12-29T03:00:00Z')).starts_at, '2026-12-29T02:00:00.000Z', 'under way, a week on')
  assert.equal(occurrence(w, at('2026-12-29T05:00:00Z')).starts_at, '2027-01-05T02:00:00.000Z', 'over: the next')
  assert.deepEqual(occurrence({ ...w, repeat: 'none' }, at('2027-06-01T00:00:00Z')), { starts_at: tue, ends_at: '2026-12-22T04:00:00.000Z' })
})

test('until: no occurrence starts after it; past it, the last one stands (and has ended)', () => {
  const series = { ...w, until: '2027-01-06T00:00:00.000Z' }
  assert.equal(occurrence(series, at('2027-01-05T03:00:00Z')).starts_at, '2027-01-05T02:00:00.000Z')
  assert.deepEqual(occurrence(series, at('2027-03-01T00:00:00Z')), { starts_at: '2027-01-05T02:00:00.000Z', ends_at: '2027-01-05T04:00:00.000Z' })
})

test('a repeating window must be shorter than how often it repeats', () => {
  assert.equal(fitsItsPeriod({ ...w, repeat: 'daily' }), true)
  assert.equal(fitsItsPeriod({ starts_at: tue, ends_at: '2026-12-23T02:00:00.000Z', repeat: 'daily' }), false)
  assert.equal(fitsItsPeriod({ starts_at: tue, ends_at: '2026-12-29T02:00:00.000Z', repeat: 'none' }), true)
})
