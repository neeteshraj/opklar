import assert from 'node:assert/strict'
import { test } from 'node:test'
import { criticalPath, lasting, repeats, selfTimes, timeByPlace, wayTo } from './trace-analysis.ts'

const span = (span_id: string, parent_span_id: string, service: string, offset_ms: number, duration_ms: number, kind = 'server', attributes: Record<string, string> = {}, name = span_id) => ({ span_id, parent_span_id, service, offset_ms, duration_ms, kind, attributes, name })

// root 0–100 calls A 0–40 and, in parallel, D 10–30; then B 50–90, which calls C 55–60.
const spans = [span('root', '', 'gateway', 0, 100), span('A', 'root', 'catalog', 0, 40), span('D', 'root', 'cache', 10, 20), span('B', 'root', 'checkout', 50, 40), span('C', 'B', 'payment', 55, 5)]

test('self time leaves out time children ran, counting overlapping children once', () => {
  assert.deepEqual(Object.fromEntries(selfTimes(spans)), { root: 20, A: 40, D: 20, B: 35, C: 5 })
})

test('a child that outlives its parent counts only while the parent ran', () => {
  assert.equal(selfTimes([span('p', '', 's', 0, 10), span('c', 'p', 's', 5, 50)]).get('p'), 5)
})

test('the critical path skips work hidden behind a longer sibling', () => {
  assert.deepEqual([...criticalPath(spans)].sort(), ['A', 'B', 'C', 'root'])
})

// gateway calls search, which asks its database twice at once, then six times in a row.
const db = { 'db.system.name': 'postgresql', 'server.address': 'timetable-db' }
const slow = [
  span('g', '', 'gateway', 0, 100),
  span('g2', 'g', 'gateway', 1, 98, 'client', { 'server.address': 'search' }),
  span('s', 'g2', 'search', 2, 96),
  span('q1', 's', 'search', 4, 10, 'client', db, 'SELECT trains'),
  span('q2', 's', 'search', 6, 10, 'client', db, 'SELECT trains'),
  ...[0, 1, 2, 3, 4, 5].map((i) => span(`n${i}`, 's', 'search', 20 + i * 12, 11, 'client', db, 'SELECT stops')),
]

test('time is spent where a request waits: the database is a place of its own, and calls at the same time count once', () => {
  const places = timeByPlace(slow)
  assert.deepEqual(places.map((p) => [p.name, p.waits, p.ms]), [['timetable-db', true, 78], ['search', false, 18], ['gateway', false, 4]])
  assert.deepEqual(wayTo(slow, places, places[0]!).map((w) => [w.name, w.ms, w.spans.length]), [['gateway', 100, 1], ['search', 96, 1], ['timetable-db', 78, 8]])
})

test('the same call again and again is one run; two alike are not', () => {
  const runs = repeats(slow)
  assert.deepEqual([...runs].map(([id, run]) => [id, run.length, lasting(run)]), [['n0', 6, 66]])
  assert.equal(repeats(slow.slice(0, 6)).size, 0)
})
