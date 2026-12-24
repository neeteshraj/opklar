import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byPresentName, metricNames } from './repository.ts'

test("Opklar's own metrics are read by both their names, whichever one asks; any other by its own", () => {
  assert.deepEqual(metricNames('opklar.worker.events'), ['opklar.worker.events', 'oriel.worker.events'])
  assert.deepEqual(metricNames('oriel.worker.events'), ['opklar.worker.events', 'oriel.worker.events'])
  assert.deepEqual(metricNames('http.server.duration'), ['http.server.duration'])
  assert.deepEqual(metricNames('shop.oriel.sold'), ['shop.oriel.sold'])
})

test("the catalog has each of Opklar's own metrics once, by its present name, as last reported", () => {
  const row = (metric: string, last_seen: string, unit = '1') => ({ metric, last_seen, unit })
  const then = '2026-12-20T00:00:00Z', now = '2026-12-24T00:00:00Z'
  assert.deepEqual(byPresentName([row('http.server.duration', now), row('opklar.lag', now, 's'), row('oriel.dropped', then), row('oriel.lag', then, 'ms')]), [
    row('http.server.duration', now), row('opklar.dropped', then), row('opklar.lag', now, 's'),
  ])
  // Back on the former version for a while: what came last counts.
  assert.deepEqual(byPresentName([row('opklar.lag', then, 's'), row('oriel.lag', now, 'ms')]), [row('opklar.lag', now, 'ms')])
})
