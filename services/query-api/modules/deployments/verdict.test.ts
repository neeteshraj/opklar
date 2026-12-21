import assert from 'node:assert/strict'
import { test } from 'node:test'
import { verdict } from './verdict.ts'

const HOUR = 3_600_000
const w = (calls: number, errors: number, p95_ms: number | null) => ({ calls, errors, p95_ms })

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
