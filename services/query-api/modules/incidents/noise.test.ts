import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Episode } from './episodes.ts'
import { analyse, byNoise } from './noise.ts'

const DAY = 86_400_000
const period = { from: Date.parse('2026-12-01T00:00:00Z'), to: Date.parse('2026-12-31T00:00:00Z') }
const ep = (day: number, minutes: number | null): Episode => {
  const start = period.from + day * DAY
  return { id: `r~${start}`, rule_id: 'r', started: new Date(start).toISOString(), ended: minutes === null ? null : new Date(start + minutes * 60_000).toISOString(), end_state: 'ok', first: '', last: '', firings: 1 }
}
const never = () => false
const always = () => true
const threshold = { type: 'threshold', op: 'above', threshold: 0.05, window_minutes: 5, reduce: 'max' }

test('flapping: mostly short incidents; a longer window and the average, and a threshold from the measure', () => {
  const r = analyse('r', [ep(1, 3), ep(2, 4), ep(3, 2), ep(4, 60), ep(5, 5)], always, period, threshold, { p1: 0, p50: 0.01, p90: 0.04, p99: 0.12, max: 0.4, unit: '1' })
  assert.equal(r.verdict, 'flapping')
  assert.equal(r.short, 4)
  assert.match(r.suggestion, /4 of 5 incidents were over within ten minutes\. Judge it over a longer window, 15 minutes instead of 5, by its average rather than its max\./)
  assert.match(r.suggestion, /p99 was 12% and its median 1%: a threshold of 12% \(now 5%\) would fire about 1% of the time/)
  assert.deepEqual(r.change, { window_minutes: 15, reduce: 'avg' })
})

test('ignored, always, noisy, fine; noisiest first', () => {
  const ignored = analyse('i', [ep(1, 30), ep(8, 30), ep(15, 30)], never, period, threshold)
  assert.equal(ignored.verdict, 'ignored')
  assert.deepEqual(ignored.change, { severity: 'info' })
  assert.match(ignored.suggestion, /Nobody acknowledged or wrote about 3 of its 3 incidents/)
  // Firing from day 2 onward: most of the period.
  const stuck = analyse('a', [ep(2, null)], always, period, threshold, { p1: 0.1, p50: 0.2, p90: 0.3, p99: 0.35, max: 0.5 })
  assert.equal(stuck.verdict, 'always')
  assert.equal(stuck.firing_share, 0.933)
  assert.deepEqual(stuck.change, { threshold: 0.35 })
  assert.match(stuck.suggestion, /firing 93% of the time.*a threshold of 0\.35 \(now 0\.05\)/)
  const busy = analyse('n', Array.from({ length: 31 }, (_, d) => ep(d % 30, 20)), always, period)
  assert.equal(busy.verdict, 'noisy')
  const fine = analyse('f', [ep(3, 45)], always, period, threshold, { p1: 0, p50: 0.01, p90: 0.02, p99: 0.03, max: 0.2 })
  assert.deepEqual([fine.verdict, fine.suggestion, fine.change], ['fine', 'Nothing to change.', null])
  assert.deepEqual(analyse('x', [ep(2, null)], always, period).change, { enabled: false })
  assert.equal(analyse('q', [], never, period).suggestion, 'It did not fire in this period.')
  // Changed after its last incident: no verdict on old settings, and nothing more to change yet.
  const changed = analyse('c', [ep(1, 3), ep(2, 4), ep(3, 2), ep(4, 3)], never, period, threshold, null, period.from + 10 * DAY)
  assert.deepEqual([changed.verdict, changed.change], ['changed', null])
  assert.match(changed.suggestion, /^Changed on 11 December, after its last incident: its 4 incidents came from earlier settings/)
  // Changed, but still firing since: judged as it is.
  assert.equal(analyse('s', [ep(2, null)], always, period, threshold, null, period.from + 10 * DAY).verdict, 'always')
  assert.deepEqual([fine, busy, ignored, stuck].sort(byNoise).map((r) => r.rule_id), ['a', 'i', 'n', 'f'])
})

test('a rule that fires below its threshold: the suggestion comes from the low end, to three digits near the whole', () => {
  const free = { type: 'threshold', op: 'below', threshold: 0.99, window_minutes: 60, reduce: 'avg' }
  const r = analyse('s', [ep(2, null)], always, period, free, { p1: 0.9634, p50: 0.985, p90: 1, p99: 1, max: 1 })
  assert.deepEqual(r.change, { threshold: 0.963 })
  assert.match(r.suggestion, /p1 was 0\.963 and its median 0\.985: a threshold of 0\.963 \(now 0\.99\) would fire about 1% of the time/)
  // A count that is often 0: "below 0" would never fire.
  assert.deepEqual(analyse('o', [ep(2, null)], always, period, { ...free, threshold: 5 }, { p1: 0, p50: 12, p90: 20, p99: 30, max: 41 }).change, { enabled: false })
})
