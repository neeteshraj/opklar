import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setDisplay } from './display.ts'
import { clock } from './format.ts'

test('clock: the chosen zone and clock; milliseconds today, before any AM/PM; the date otherwise', () => {
  setDisplay({ timezone: 'UTC', clock: '24h' })
  assert.match(clock('2026-12-01T13:05:09.123Z'), /13:05:09$/)
  setDisplay({ timezone: 'America/New_York', clock: '12h' })
  assert.match(clock('2026-12-01T13:05:09.123Z'), /08:05:09\s?(AM|am)$/)
  const today = clock(new Date().toISOString())
  assert.match(today, /^\d\d:\d\d:\d\d\.\d{3}\s?(AM|PM|am|pm)$/)
  setDisplay({})
})
