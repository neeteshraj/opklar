import assert from 'node:assert/strict'
import { test } from 'node:test'
import { criticalPath, selfTimes, timeByService } from './trace-analysis.ts'

const span = (span_id: string, parent_span_id: string, service: string, offset_ms: number, duration_ms: number) => ({ span_id, parent_span_id, service, offset_ms, duration_ms })

// root 0–100 calls A 0–40 and, in parallel, D 10–30; then B 50–90, which calls C 55–60.
const spans = [span('root', '', 'gateway', 0, 100), span('A', 'root', 'catalog', 0, 40), span('D', 'root', 'cache', 10, 20), span('B', 'root', 'checkout', 50, 40), span('C', 'B', 'payment', 55, 5)]

test('self time leaves out time children ran, counting overlapping children once', () => {
  assert.deepEqual(Object.fromEntries(selfTimes(spans)), { root: 20, A: 40, D: 20, B: 35, C: 5 })
  assert.deepEqual(timeByService(spans)[0], { service: 'catalog', ms: 40 })
})

test('a child that outlives its parent counts only while the parent ran', () => {
  assert.equal(selfTimes([span('p', '', 's', 0, 10), span('c', 'p', 's', 5, 50)]).get('p'), 5)
})

test('the critical path skips work hidden behind a longer sibling', () => {
  assert.deepEqual([...criticalPath(spans)].sort(), ['A', 'B', 'C', 'root'])
})
