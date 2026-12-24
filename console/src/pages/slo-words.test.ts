import assert from 'node:assert/strict'
import { test } from 'node:test'
import { goneIn, headlineOf, nines, paceOf, promiseOf, sentenceOf, type Slo, spentOf, standingOf } from './slo-words.ts'

// A number and its unit are held together by a space that does not break.
const plain = (s?: string | null) => s?.replaceAll('\u00a0', ' ')
const slo = (patch: Partial<Slo> = {}): Slo => ({ id: '1', name: 'Search answers', description: '', service: 'search', kind: 'latency', threshold_ms: 500, objective: 0.99, window_days: 7, sli: 0.9856, total: 8800, bad: 127, remaining: -0.44, burn_1h: 12, burn_6h: 2.1, status: 'breached', ...patch })
const check = { id: 'c', name: 'lomme.example', url: '', interval_seconds: 60 }

test('a promise in a few words, and as a sentence', () => {
  assert.equal(plain(promiseOf(slo())), '99% within 500 ms, over 7 days')
  assert.equal(plain(promiseOf(slo({ threshold_ms: 2500, window_days: 1 }))), '99% within 2.5 s, over 1 day')
  assert.equal(sentenceOf(slo({ kind: 'availability', objective: 0.9995, window_days: 30 }), 'checkout'), '99.95% of requests to checkout succeed, over 30 days')
  assert.equal(sentenceOf(slo({ kind: 'uptime' }), 'lomme.example'), '99% of checks of lomme.example pass, over 7 days')
  assert.equal(nines(0.99939), '99.939%')
  assert.deepEqual([1 - 0.9999, 1 - 0.99999, 0.045].map(nines), ['0.01%', '0.001%', '4.5%'])
})

test('what is left is never rounded to all or nothing', () => {
  assert.equal(headlineOf(slo()), 'The budget is spent')
  assert.equal(headlineOf(slo({ remaining: 0.996, status: 'healthy' })), '99% of the budget is left')
  assert.equal(headlineOf(slo({ remaining: 0.004, status: 'at risk' })), 'Less than 1% of the budget is left')
  assert.equal(headlineOf(slo({ remaining: 1, status: 'healthy' })), 'All of the budget is left')
  assert.equal(headlineOf(slo({ remaining: 0.59, burn_1h: 22.8, status: 'burning fast' })), 'The budget burns 23 times too fast')
})

test('how fast it goes, and when it is gone', () => {
  assert.deepEqual([null, 0, 0.8, 1.04, 1.1, 12].map(paceOf), ['–', 'not at all', 'slowly enough', 'slowly enough', '1.1 times too fast', '12 times too fast'])
  assert.equal(plain(goneIn(slo({ remaining: 0.59, window_days: 30, burn_1h: 22.8 }))), '18 h')
  assert.equal(goneIn(slo()), null)
  assert.equal(goneIn(slo({ remaining: 0.5, burn_1h: 0.4 })), null)
})

test('requests are counted, and the failures of a check are time', () => {
  assert.deepEqual(spentOf(slo()), { label: 'Too slow', bad: '127', allowed: '88' })
  const down = spentOf(slo({ kind: 'uptime', check, objective: 0.999, total: 43_200, bad: 3 }))
  assert.deepEqual([down.label, plain(down.bad), plain(down.allowed)], ['Down', '3 min', '43 min 12 s'])
  assert.equal(spentOf(slo({ kind: 'uptime', check, total: 794, bad: 0 })).bad, 'Never')
})

test('the list names the one that is in trouble, and never says all is well over a gap', () => {
  const well = slo({ status: 'healthy' })
  const silent = slo({ status: 'no data', remaining: null })
  assert.deepEqual(standingOf([well, slo({ status: 'at risk' })]), { tone: 'amber', words: 'search is at risk' })
  assert.deepEqual(standingOf([slo({ status: 'at risk' }), slo(), well]), { tone: 'red', words: '2 of 3 need a look' })
  assert.deepEqual(standingOf([well, silent]), { tone: 'grey', words: '1 of 2 not measured yet' })
  assert.deepEqual(standingOf([well, well]), { tone: 'green', words: 'All 2 are kept' })
  assert.equal(standingOf([]), null)
})
