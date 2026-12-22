import assert from 'node:assert/strict'
import { test } from 'node:test'
import { episodes } from './episodes.ts'

const ev = (rule_id: string, at: string, state: string, message = state) => ({ rule_id, at: `2026-12-22T${at}:00.000Z`, state, value: null, message })

test('episodes: firing to ok or no data; new firings while open join it; open ones first, newest first', () => {
  const out = episodes([
    ev('a', '10:00', 'firing', 'checkout 5%'),
    ev('a', '10:05', 'firing', 'checkout 5%, payment 3%'),
    ev('a', '10:20', 'ok'),
    ev('b', '09:00', 'ok'),
    ev('b', '11:00', 'firing', 'disk 95%'),
    ev('a', '12:00', 'firing', 'checkout 7%'),
    ev('a', '12:30', 'nodata'),
    ev('c', '08:00', 'firing', 'lag'),
  ])
  assert.deepEqual(
    out.map((e) => [e.rule_id, e.started.slice(11, 16), e.ended?.slice(11, 16) ?? null, e.end_state, e.firings, e.first, e.last]),
    [
      ['b', '11:00', null, null, 1, 'disk 95%', 'disk 95%'],
      ['c', '08:00', null, null, 1, 'lag', 'lag'],
      ['a', '12:00', '12:30', 'nodata', 1, 'checkout 7%', 'checkout 7%'],
      ['a', '10:00', '10:20', 'ok', 2, 'checkout 5%', 'checkout 5%, payment 3%'],
    ],
  )
  assert.equal(out[3]!.id, `a~${Date.parse('2026-12-22T10:00:00.000Z')}`)
})
