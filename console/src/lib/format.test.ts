import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromField, setDisplay, toField } from './display.ts'
import { between, bytes, clock, dateOf, duration, many, moment, percent, rate, roughly, until, when } from './format.ts'

test('clock: the chosen zone and clock; milliseconds today, before any AM/PM; the date otherwise', () => {
  setDisplay({ timezone: 'UTC', clock: '24h' })
  assert.match(clock('2026-12-01T13:05:09.123Z'), /13:05:09$/)
  setDisplay({ timezone: 'America/New_York', clock: '12h' })
  assert.match(clock('2026-12-01T13:05:09.123Z'), /08:05:09\s?(AM|am)$/)
  setDisplay({ timezone: 'UTC', clock: '24h' })
  assert.match(clock('2026-12-01T00:05:09.123Z'), /00:05:09$/)
  setDisplay({ timezone: 'America/New_York', clock: '12h' })
  const today = clock(new Date().toISOString())
  assert.match(today, /^\d\d:\d\d:\d\d\.\d{3}\s?(AM|PM|am|pm)$/)
  setDisplay({})
})

test('numbers with their units, as one says them', () => {
  const say = (f: (v: number) => string, ...v: number[]) => v.map((x) => f(x).replaceAll('\u00a0', ' '))
  assert.deepEqual(say(duration, 0, 0.84, 2.41, 96.4, 640, 2410, 12_400, 119_999, 125_000, 3_600_000, 12_000_000, 187_200_000), ['0 ms', '840 µs', '2.4 ms', '96 ms', '640 ms', '2.41 s', '12.4 s', '2 min', '2 min 5 s', '1 h', '3 h 20 min', '2 d 4 h'])
  assert.deepEqual(say(rate, 0.157, 3.9, 38.4, 1234, 45_600), ['9.42/min', '3.9/s', '38.4/s', '1,234/s', '45.6K/s'])
  assert.deepEqual(say(percent, 0, 0.0005, 0.031, 0.4237, 0.9995, 1), ['0%', '0.05%', '3.1%', '42.4%', '99.95%', '100%'])
  assert.deepEqual(say(bytes, 512, 200 * 1024 ** 2, 1.5 * 1024 ** 3), ['512 B', '200 MB', '1.5 GB'])
  assert.deepEqual([0, 1, 2, 45_600].map((n) => many(n, 'line')), ['0 lines', '1 line', '2 lines', '45.6K lines'])
})

test('when it began and until when it goes on, as one says it', () => {
  setDisplay({ timezone: 'UTC', clock: '24h' })
  const now = Date.parse('2026-12-23T14:28:00Z') // a Wednesday
  assert.equal(when('2026-12-23T14:02:00Z', now), '14:02')
  assert.equal(when('2026-12-22T23:59:00Z', now), 'Yesterday')
  assert.match(when('2026-12-17T08:00:00Z', now), /17/)
  assert.equal(until('2026-12-23T18:00:00Z', now), '18:00')
  assert.equal(until('2026-12-24T09:00:00Z', now), '09:00 tomorrow')
  assert.match(until('2026-12-28T09:00:00Z', now), /^09:00 on \p{L}+$/u)
  assert.match(until('2027-01-17T09:00:00Z', now), /17/)
  // A day of the week is one still to come: what is over says its date.
  assert.match(until('2026-12-21T09:00:00Z', now), /^09:00 on .*21/)
  assert.equal(moment('2026-12-23T14:02:00Z', now), '14:02')
  assert.match(moment(Date.parse('2026-12-22T03:00:00Z'), now), /22.*03:00/)
  assert.match(dateOf('2027-02-23T03:00:00Z'), /23.*2027|2027.*23/)
  assert.equal(between('2026-12-23T15:40:00Z', '2026-12-23T17:40:00Z', now), '15:40 to 17:40')
  assert.equal(between('2026-12-24T02:00:00Z', '2026-12-24T04:00:00Z', now), '02:00 to 04:00 tomorrow')
  assert.match(between('2026-12-19T23:00:00Z', '2026-12-20T01:00:00Z', now), /^23:00 on .*19.* to 01:00 on .*20/)
  assert.deepEqual([26 * 60_000 + 40_000, 3.9 * 3_600_000, 86_400_000, 50 * 3_600_000].map((ms) => roughly(ms).replace('\u00a0', ' ')), ['26 min', '3 h', '1 day', '2 days'])
  setDisplay({})
})

test('a field holds a time in the zone of the profile, not of the browser', () => {
  setDisplay({ timezone: 'Europe/Oslo', clock: '24h' })
  assert.equal(toField(Date.parse('2026-12-24T19:00:00Z')), '2026-12-24T20:00')
  assert.equal(fromField('2026-12-24T20:00'), Date.parse('2026-12-24T19:00:00Z'))
  // The night the clocks go forward: 01:30 is still winter time, 03:30 is summer time.
  assert.equal(fromField('2026-03-29T01:30'), Date.parse('2026-03-29T00:30:00Z'))
  assert.equal(fromField('2026-03-29T03:30'), Date.parse('2026-03-29T01:30:00Z'))
  // A field one has just emptied.
  assert.ok(Number.isNaN(fromField('')))
  setDisplay({ timezone: 'America/New_York', clock: '12h' })
  assert.equal(toField(Date.parse('2026-12-24T19:00:00Z')), '2026-12-24T14:00')
  setDisplay({})
})
