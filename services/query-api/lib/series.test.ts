import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lines, stepsOf, withZeros } from './series.ts'

const T0 = 1_700_000_040 // on a whole minute
const window = { from: (T0 + 25) * 1000, to: (T0 + 300) * 1000 }
const rows = [
  { bucket: T0 + 60, label: 'error', n: 3 },
  { bucket: T0 + 180, label: 'error', n: 1 },
  { bucket: T0 + 180, label: 'warn', n: 9 },
]
const at = (points: [number, number | null][]) => points.map(([t, v]) => [(t - T0) / 60, v])

test('a count has every bucket of its window, 0 where nothing happened; other measures keep their gaps', () => {
  const counted = lines(rows, (r) => r.n, 30, 'level', { window, step: 60 })
  assert.deepEqual(counted.series.map((s) => s.labels.level), ['warn', 'error'], 'most first')
  assert.deepEqual(at(counted.series[1]!.points), [[0, 0], [1, 3], [2, 0], [3, 1], [4, 0]])
  assert.deepEqual(at(lines(rows, (r) => r.n, 30, 'level').series[1]!.points), [[1, 3], [3, 1]])
  assert.deepEqual([counted.truncated, lines(rows, (r) => r.n, 1, 'level').truncated], [false, true])
})

test('nothing at all: a line of zeros for everything together, no line for a split or for what cannot be 0', () => {
  assert.deepEqual(at(lines([], () => 0, 30, undefined, { window, step: 60 }).series[0]!.points), [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]])
  assert.deepEqual(lines([], () => 0, 30, 'level', { window, step: 60 }).series, [])
  assert.deepEqual(lines([], () => null, 30).series, [])
})

test('never past now', () => {
  const now = Date.now()
  const { points } = lines([], () => 0, 30, undefined, { window: { from: now - 600_000, to: now + 600_000 }, step: 60 }).series[0]!
  assert.ok(points.at(-1)![0] * 1000 <= Date.now() && points.length <= 12, JSON.stringify(points.at(-1)))
})

test('for a rule: whole buckets only, and an empty one is 0 once it has had time to arrive', () => {
  const judged = (points: [number, number][], seconds: number) => at(withZeros(points.map(([m, v]) => [T0 + m * 60, v]), T0, (T0 + seconds) * 1000, 60))
  assert.deepEqual(judged([[1, 5]], 4 * 60 + 10), [[0, 0], [1, 5], [2, 0]], 'minute 3 ended ten seconds ago: its rows may be on their way')
  assert.deepEqual(judged([[1, 5]], 4 * 60 + 40), [[0, 0], [1, 5], [2, 0], [3, 0]])
  assert.deepEqual(judged([[1, 5], [3, 2]], 4 * 60 + 10), [[0, 0], [1, 5], [2, 0], [3, 2]], 'it has one: it is known')
  assert.deepEqual(judged([[1, 5], [4, 1]], 4 * 60 + 40), [[0, 0], [1, 5], [2, 0], [3, 0]], 'minute 4 is still filling')
})

test('steps: as asked, else by the window, and one for a whole window from its own start', () => {
  const w = { from: T0 * 1000 + 250, to: (T0 + 3600) * 1000 }
  assert.deepEqual(stepsOf(w), { step: 60, origin: 0 })
  assert.deepEqual(stepsOf(w, 300), { step: 300, origin: 0 })
  assert.deepEqual(stepsOf(w, 'whole'), { step: 3600, origin: w.from })
})
