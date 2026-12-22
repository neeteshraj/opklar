import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calendar, shifts } from './calendar.ts'
import { scheduleSchema } from './oncall.ts'

const T = Date.parse
const base = { ...scheduleSchema.parse({ name: 'Ops, core', members: ['ann@x.io', 'bo@x.io'], rotation: 'weekly', start: '2026-12-07' }), id: 's1' }
const cover = (who: string, from: string, to: string, reason = '') => ({ who, from, to, reason })
const brief = (s: typeof base, from: string, to: string) => shifts(s, T(from), T(to)).map((x) => `${x.who[0]} ${new Date(x.from).toISOString().slice(5, 13)} ${new Date(x.to).toISOString().slice(5, 13)}${x.covering ? ` for ${x.covering[0]}` : ''}`)

test('shifts: each turn whole, and a cover splits the turn it falls in', () => {
  assert.deepEqual(brief(base, '2026-12-10T00:00:00Z', '2026-12-22T00:00:00Z'), ['a 12-07T09 12-14T09', 'b 12-14T09 12-21T09', 'a 12-21T09 12-28T09'])
  const covered = { ...base, overrides: [cover('cy@x.io', '2026-12-16T09:00:00Z', '2026-12-22T09:00:00Z')] }
  assert.deepEqual(brief(covered, '2026-12-14T09:00:00Z', '2026-12-23T00:00:00Z'), ['b 12-14T09 12-16T09', 'c 12-16T09 12-21T09 for b', 'c 12-21T09 12-22T09 for a', 'a 12-22T09 12-28T09'])
})

test('shifts: a cover inside another, and a schedule of one', () => {
  const nested = { ...base, overrides: [cover('cy@x.io', '2026-12-15T00:00:00Z', '2026-12-18T00:00:00Z'), cover('di@x.io', '2026-12-16T00:00:00Z', '2026-12-17T00:00:00Z')] }
  assert.deepEqual(brief(nested, '2026-12-14T09:00:00Z', '2026-12-20T00:00:00Z'), ['b 12-14T09 12-15T00', 'c 12-15T00 12-16T00 for b', 'd 12-16T00 12-17T00 for b', 'c 12-17T00 12-18T00 for b', 'b 12-18T00 12-21T09'])
  assert.equal(shifts({ ...base, members: ['ann@x.io'], rotation: 'daily' }, T('2026-12-10T09:00:00Z'), T('2026-12-13T09:00:00Z')).length, 3)
})

test('the feed: valid lines, escaped text, stable ids, one person when asked', () => {
  const s = { ...base, overrides: [cover('cy@x.io', '2026-12-23T09:00:00Z', '2026-12-24T09:00:00Z', `Ann is off;\nEND:VCALENDAR ${'é'.repeat(60)}`)] }
  const ics = calendar(s, undefined, T('2026-12-22T12:00:00Z'))
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n') && ics.endsWith('\r\nEND:VCALENDAR\r\n'))
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75 && !l.includes('\n')))
  assert.equal(ics.match(/^END:VCALENDAR/gm)!.length, 1)
  const flat = ics.replaceAll('\r\n ', '')
  assert.match(flat, /DTSTART:20261223T090000Z\r\nDTEND:20261224T090000Z\r\nSUMMARY:cy@x\.io on call: Ops\\, core\r\nDESCRIPTION:Covering for ann@x\.io: Ann is off\\;\\nEND:VCALENDAR é{60}/)
  const uids = (text: string) => text.match(/UID:\S+/g)!
  assert.equal(new Set(uids(ics)).size, uids(ics).length)
  assert.ok(uids(calendar(s, undefined, T('2026-12-25T12:00:00Z'))).includes(`UID:s1-${T('2026-12-23T09:00:00Z')}@oriel`))
  assert.equal(uids(calendar(s, 'CY@x.io', T('2026-12-22T12:00:00Z'))).length, 1)
})
