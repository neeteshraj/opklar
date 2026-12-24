import assert from 'node:assert/strict'
import { test } from 'node:test'
import { joined, verdict } from './verdict.ts'

const HOUR = 3_600_000
const w = (calls: number, errors: number, p95_ms: number | null) => ({ calls, errors, p95_ms })

test('found and reported deploys are one list: a report joins the find of its version nearest to it, or stands alone', () => {
  const [noon, minute] = [Date.parse('2026-12-23T12:00:00Z'), 60_000]
  const found = (version: string, at: number, back: 0 | 1 = 0, environment = '') => ({ service: 'payment', environment, version, at: noon + at * minute, last: noon, back })
  const report = (version: string, at: number) => ({ service: 'payment', version, at: new Date(noon + at * minute).toISOString(), environment: 'production', commit_sha: 'abc', url: '', description: '' })
  const list = (...args: Parameters<typeof joined>) => joined(...args).map((d) => [d.version, (d.at - noon) / minute, d.source, !!d.back, d.commit_sha])
  const out = [found('1.4', -9000), found('1.5', 2), found('1.4', 22, 1)]
  assert.deepEqual(list(out, [report('1.5', 0), report('1.4', 21)]), [['1.4', 21, 'reported', true, 'abc'], ['1.5', 0, 'reported', false, 'abc'], ['1.4', -9000, 'detected', false, undefined]])
  assert.deepEqual(list([found('1.5', 2)], [report('1.5', 50)]), [['1.5', 50, 'reported', false, 'abc']], 'reported 48 minutes late')
  assert.deepEqual(list([found('1.5', 2)], [report('1.5', 90)]).length, 2, 'too late to be the same')
  assert.deepEqual(list([], [report('1.5', 0)]), [['1.5', 0, 'reported', false, 'abc']], 'no traffic yet')
  // Out in two environments at about the same time: the report is of the one it names, or of the nearest where CI has a name of its own for it.
  const both = [found('1.5', 1, 0, 'staging'), found('1.5', 6, 0, 'production')]
  assert.deepEqual(joined(both, [report('1.5', 0)]).map((d) => [d.environment, d.source]), [['staging', 'detected'], ['production', 'reported']])
  assert.deepEqual(joined(both, [{ ...report('1.5', 0), environment: 'live' }]).map((d) => [d.environment, d.source]), [['production', 'detected'], ['live', 'reported']])
  assert.deepEqual(joined(both, [{ ...report('1.5', 5), environment: '' }]).map((d) => [d.environment, d.source]), [['production', 'reported'], ['staging', 'detected']])
})

test('too soon to say, and too little traffic to say', () => {
  assert.equal(verdict(w(1000, 0, 100), w(1000, 500, 900), 10 * 60_000).verdict, 'watching')
  assert.equal(verdict(w(10, 0, 100), w(1000, 500, 900), HOUR).verdict, 'quiet')
})

test('errors: worse only when clearly so, in ratio and in points', () => {
  assert.equal(verdict(w(1000, 10, 100), w(1000, 40, 100), HOUR).errors, 'worse', '1% to 4%')
  assert.equal(verdict(w(1000, 1, 100), w(1000, 3, 100), HOUR).errors, 'same', '0.1% to 0.3% is not a whole point')
  assert.equal(verdict(w(1000, 100, 100), w(1000, 120, 100), HOUR).errors, 'same', '10% to 12% is not 1.5×')
  assert.equal(verdict(w(1000, 50, 100), w(1000, 5, 100), HOUR).errors, 'better')
})

test('latency: worse when 25% and 50 ms slower; either makes the deploy worse', () => {
  assert.equal(verdict(w(500, 0, 200), w(500, 0, 400), HOUR).latency, 'worse')
  assert.equal(verdict(w(500, 0, 20), w(500, 0, 40), HOUR).latency, 'same', 'twice as slow, but only 20 ms')
  assert.equal(verdict(w(500, 0, 400), w(500, 0, 200), HOUR).latency, 'better')
  assert.deepEqual(verdict(w(500, 0, 400), w(500, 25, 200), HOUR), { verdict: 'worse', errors: 'worse', latency: 'better' })
  assert.equal(verdict(w(500, 0, 200), w(500, 0, 210), HOUR).verdict, 'same')
})
