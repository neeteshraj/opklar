import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Bar, slotsOf } from './uptime-strip.ts'

const HOUR = 3_600_000
const now = Date.parse('2026-12-23T14:20:00Z')
const at = (hour: number) => Date.parse('2026-12-23T00:00:00Z') + hour * HOUR
const bar = (hour: number, failed = 0, avg_ms: number | null = 40, n = 60): Bar => ({ t: at(hour), n, failed, avg_ms })
/** The six hours up to now. */
const six = (bars: Bar[], reach: number, upSince?: number) => slotsOf(bars, { step: HOUR, count: 6, reach, upSince, now })
const tones = (...of: Parameters<typeof six>) => six(...of).map((s) => s.tone).join(' ')

test('a bar for each hour up to this one, by what came back in it', () => {
  assert.equal(six([], 0)[0]!.from, at(9))
  assert.equal(tones([bar(9), bar(9.5), bar(10, 60), bar(11, 1), bar(12), bar(12.5, 0, 900), bar(14)], 60_000), 'green red amber amber grey green')
  assert.match(six([bar(14, 15)], 0).at(-1)!.says, /: 25% failed$/)
})

test('where nothing was due the answer before still stands, until the next one is late', () => {
  assert.equal(tones([bar(3, 0, null, 1)], 24 * HOUR), 'green green green green green green')
  assert.equal(tones([bar(9, 0, null, 1), bar(11, 1, null, 1)], 2 * HOUR), 'green green red red grey grey')
  assert.match(six([bar(3, 0, null, 1)], 24 * HOUR)[0]!.says, /: nothing due$/)
})

test('before the first answer we have, a check that was up all along was up', () => {
  assert.equal(tones([bar(12, 0, null, 1)], 24 * HOUR, at(-72)), 'green green green green green green')
  assert.equal(tones([bar(12, 0, null, 1)], 24 * HOUR, at(12)), 'grey grey grey green green green')
  // One that is asked every minute has a gap there.
  assert.equal(tones([bar(12), bar(13), bar(14)], 120_000, at(-72)), 'grey grey grey green green green')
})
