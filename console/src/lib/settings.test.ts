import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setDisplay } from './display.ts'
import { DAYS, device, hoursOf, nextAt, readable, told, week } from './settings.ts'

test('the audit trail in words', () => {
  assert.equal(told('POST /v1/projects/:project/keys'), 'Made an API key')
  assert.equal(told('POST /v1/projects/:project/keys', false), 'Tried to make an API key')
  assert.equal(told('DELETE /v1/projects/:project/keys/:key'), 'Revoked an API key')
  assert.equal(told('PUT /v1/alerts/:id'), 'Changed an alert rule')
  assert.equal(told('DELETE /v1/alerts/windows/:id'), 'Deleted a maintenance window')
  assert.equal(told('PUT /v1/alerts/:id/silence'), 'Silenced an alert')
  assert.equal(told('POST /v1/auth/signin'), 'Signed in')
  assert.equal(told('POST /v1/reports/weekly/send'), 'Sent the weekly report')
  assert.equal(told('POST /v1/configuration/import?dry_run=true'), 'Previewed the import of a setup')
  // One that has no words yet, and the reads that are recorded when the server's owner asks for them.
  assert.equal(told('POST /v1/new-things/:id/polish'), 'Made new things polish')
  assert.equal(told('GET /v1/services/:service/operations'), 'Read services operations')
})

test('ids stay out of the words, names do not', () => {
  for (const id of ['670eae6c8fa1', '8a4242e4-ae36-44c8-bf66-bbd9b3616d6e', '8a4242e4-ae36-44c8-bf66-bbd9b3616d6e~1797991938474', 'r_665f1f49', '51bfc75c569f22a3']) assert.equal(readable(id), false, id)
  for (const name of ['search', 'app.js.map', '5.0.1', 'singapore', 'ann@mail.example', 'stripe_key', 'cafe']) assert.equal(readable(name), true, name)
})

test('devices by their user agent', () => {
  assert.equal(device('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'), 'Chrome on macOS')
  assert.equal(device('curl/8.9.1'), 'A script')
  assert.equal(device(''), 'A browser')
})

test('the week on one’s own clock', () => {
  const now = Date.parse('2026-12-23T12:00:00Z') // a Wednesday
  assert.equal(new Date(nextAt(1, 7, now)).toISOString(), '2026-12-28T07:00:00.000Z')
  assert.equal(new Date(nextAt(3, 12, now)).toISOString(), '2026-12-30T12:00:00.000Z')
  const at = (weekday: number, hour: number) => week(now)[weekday * 24 + hour]!
  setDisplay({ timezone: 'Europe/Oslo' })
  assert.deepEqual([at(1, 7).day, at(1, 7).time], [DAYS[0], '08:00'])
  // A zone that is off by part of an hour, and one where the day is another.
  setDisplay({ timezone: 'Asia/Kathmandu' })
  assert.deepEqual([at(1, 7).day, at(1, 7).time], [DAYS[0], '12:45'])
  assert.deepEqual([hoursOf(week(now), DAYS[0]!)[0]!.time, hoursOf(week(now), DAYS[0]!).length], ['00:45', 24])
  setDisplay({ timezone: 'America/New_York' })
  assert.deepEqual([at(1, 3).day, at(1, 3).time], [DAYS[6], '22:00'])
  // Every day has its 24 hours, all of that day, wherever one is.
  for (const timezone of ['UTC', 'Europe/Oslo', 'Asia/Kathmandu', 'America/New_York', 'Pacific/Kiritimati']) {
    setDisplay({ timezone })
    for (const day of DAYS) assert.ok(hoursOf(week(now), day).every((s) => s.day === day), `${timezone} ${day}`)
  }
  setDisplay({})
})
