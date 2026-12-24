import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byKind, byModel, type LlmCalls, standouts, type Model } from './llm-figures.ts'

const model = (name: string, calls: number, cost: number | null, p95_ms: number): Model => ({ model: name, provider: '', calls, errors: 0, p50_ms: 0, p95_ms, input_tokens: 0, output_tokens: 0, cost })
const sums = (calls: number, input_tokens: number, output_tokens: number, cost: number | null, errors = 0) => ({ calls, errors, input_tokens, output_tokens, avg_ms: 0, cost, cache_read_tokens: 0, cache_write_tokens: 0 })
const answer = (change: Partial<LlmCalls>): LlmCalls => ({ step: 60, totals: sums(0, 0, 0, null), previous: sums(0, 0, 0, null), models: [], series: [], buckets: [], errors: [], services: [], recent: [], ...change })

test('the kinds of tokens add up to the same bars as the models, though the cache is part of what was sent', () => {
  const times = [0, 60, 120]
  const kinds = byKind([{ t: 60, input_tokens: 100, output_tokens: 10, cache_read_tokens: 60, cache_write_tokens: 15, avg_ms: 0, p95_ms: 0 }], times)
  assert.deepEqual(kinds.map((k) => [k.name, k.values]), [['sent, not cached', [0, 25, 0]], ['read from the cache', [0, 60, 0]], ['written to the cache', [0, 15, 0]], ['received', [0, 10, 0]]])
  const models = byModel([{ t: 60, model: 'small', tokens: 10 }, { t: 60, model: 'large', tokens: 100 }, { t: 999, model: 'gone', tokens: 5 }], times)
  assert.deepEqual(models.map((m) => [m.name, m.values[1]]), [['large', 100], ['small', 10]])
})

test('more models than colours: the smallest are one, and nothing is lost', () => {
  const rows = byModel(Array.from({ length: 12 }, (_, i) => ({ t: 0, model: `m${i}`, tokens: i + 1 })), [0])
  assert.deepEqual([rows.length, rows[0]!.name, rows.at(-1)!.name], [8, 'm11', '5 others'])
  assert.equal(rows.reduce((n, r) => n + r.values[0]!, 0), 78)
})

test('what stands out: more tokens with each call, who costs the most, what fails', () => {
  const said = standouts(answer({
    totals: sums(100, 27_000, 1000, 10, 4),
    previous: sums(50, 4500, 500, 2),
    models: [model('quick', 70, 3, 900), model('clever', 30, 7, 3800)],
    errors: [{ type: 'overloaded_error', errors: 3, model: 'quick' }],
  }))
  assert.deepEqual(said, [
    ['2.8 times', 'as many tokens with each call as before: 270 sent, 10 received'],
    ['70%', 'of the cost is clever, with 30% of the calls'],
    ['75%', 'of the failures are overloaded_error, most often on quick'],
    ['3.80\u00a0s', 'is the p95 of clever, the slowest model'],
  ])
})

test('one model, no tokens and no cost reported: nothing is made up', () => {
  assert.deepEqual(standouts(answer({ totals: sums(5, 0, 0, null), models: [model('only', 5, null, 10)] })), [])
  assert.deepEqual(standouts(answer({ totals: sums(5, 50, 5, null), models: [model('only', 5, null, 10)] })), [['11', 'tokens with each call: 10 sent, 1 received']])
})
