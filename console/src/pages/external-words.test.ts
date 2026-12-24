import assert from 'node:assert/strict'
import { test } from 'node:test'
import { standingOf, troubleOf, worstFirst } from './external-words.ts'

const host = (target: string, error_rate: number, p95_ms: number, calls = 100) => ({ target, calls, error_rate, p95_ms })
const bank = host('bank.example', 0.058, 569)
const model = host('unknown', 0.0056, 3500, 500)
const kafka = host('kafka', 0, 9, 9000)

test('what is wrong with calls is what is worse of the two', () => {
  assert.equal(troubleOf('external', bank).wrong, 'fails')
  assert.equal(troubleOf('external', model).wrong, 'slow')
  // Failing a little and very slow is red for being slow.
  assert.deepEqual(troubleOf('external', host('x', 0.012, 3500)), { tone: 'red', rank: 1, wrong: 'slow' })
  assert.equal(troubleOf('external', kafka).wrong, null)
  // A cache is held to another limit than an address on the internet.
  assert.equal(troubleOf('cache', host('redis', 0, 40)).tone, 'amber')
})

test('the list names the worst, failing before slow, and how many more need a look', () => {
  const says = (...all: (typeof bank)[]) => standingOf(all)?.words.replaceAll('\u00a0', ' ')
  assert.deepEqual(worstFirst([kafka, bank, model]).map((h) => h.target), ['bank.example', 'unknown', 'kafka'])
  assert.equal(says(kafka, bank), 'bank.example fails 5.8%')
  assert.equal(says(kafka, model), 'Unknown address takes 3.50 s')
  assert.equal(says(bank, host('mail.example', 0.02, 100), kafka), 'bank.example fails 5.8%, 1 more needs a look')
  assert.equal(says(kafka, host('gateway', 0, 9)), 'All 2 working')
  assert.equal(standingOf([]), null)
})
