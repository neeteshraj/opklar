import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AREAS, areaOf, jumped, nameNow, OWN, reporterOf, trendOf, unitInWords } from './metric-words.ts'

test('a metric in plain words', () => {
  assert.equal(areaOf('http.server.request.duration'), 'HTTP')
  assert.equal(areaOf('rpc.server.duration'), 'RPC and gRPC')
  assert.equal(areaOf('kafka.consumer_group.lag'), 'Messaging')
  assert.equal(areaOf('go_goroutines'), 'Runtime')
  assert.equal(areaOf('shop.tickets.sold'), OWN)
  // The list has a part for every area: a metric of one it does not know would be nowhere.
  assert.deepEqual(['http', 'rpc', 'messaging', 'db', 'k8s', 'container', 'system', 'process', 'faas', 'shop'].filter((first) => !AREAS.includes(areaOf(`${first}.x`))), [])
  assert.deepEqual(['k8s.pod.phase', 'system.memory.usage', 'shop.tickets.sold'].map(reporterOf), ['k8s.node.name', 'host.name', 'service'])
  assert.equal(unitInWords('By'), 'bytes')
  assert.equal(unitInWords('1'), 'percent')
  assert.equal(unitInWords('{query}'), 'queries')
  assert.equal(unitInWords('{process}'), 'processes')
  assert.equal(unitInWords('By/s'), 'bytes per second')
  assert.equal(unitInWords('{request}/min'), 'requests per minute')
  assert.equal(unitInWords('NOK'), 'NOK')
  assert.equal(unitInWords(''), '')
})

test('the line that went up is found, one that only shakes is not', () => {
  const steady = { name: 'steady', values: Array.from({ length: 60 }, (_, i) => (i % 9 ? 300 : 2200)) }
  const slower = { name: 'slower', values: Array.from({ length: 60 }, (_, i) => (i < 10 ? 96 : 2470)) }
  const quiet = { name: 'quiet', values: Array.from({ length: 60 }, () => null) }
  assert.deepEqual(jumped([steady, slower, quiet]), { line: slower, was: 96, now: 2470 })
  // Half an hour into the trouble, six hours of five minutes each already show it. One bad moment is not trouble.
  const lately = { name: 'lately', values: Array.from({ length: 72 }, (_, i) => (i < 66 ? 120 : 2400)) }
  const moment = { name: 'moment', values: Array.from({ length: 72 }, (_, i) => (i === 70 ? 2400 : 120)) }
  assert.equal(jumped([steady, lately])?.line, lately)
  assert.equal(jumped([steady, quiet, moment]), null)
  assert.equal(jumped([]), null)
  // Three times next to nothing is still next to nothing.
  assert.equal(jumped([{ values: Array.from({ length: 60 }, (_, i) => (i < 30 ? 1 : 3.1)) }], 10), null)
})

test('one small line for all who report a metric', () => {
  const series: { points: [number, number | null][] }[] = [{ points: [[60, 1], [120, 3], [180, 9]] }, { points: [[60, 3]] }]
  const range = { from: 60_000, to: 240_000 }
  assert.deepEqual(trendOf({ series, interval_seconds: 60, agg: 'rate' }, range, 999_000), [4, 3, 9])
  assert.deepEqual(trendOf({ series, interval_seconds: 60, agg: 'avg' }, range, 999_000), [2, 3, 9])
  // Half a minute into the last step, it is not drawn yet.
  assert.deepEqual(trendOf({ series, interval_seconds: 60, agg: 'avg' }, range, 210_000), [2, 3])
})

test("a rule or a link from when Opklar was called Oriel finds the metric under its present name", () => {
  assert.equal(nameNow('oriel.ingest.duration'), 'opklar.ingest.duration')
  assert.equal(nameNow('opklar.ingest.duration'), 'opklar.ingest.duration')
  assert.equal(nameNow('shop.oriel.sold'), 'shop.oriel.sold')
  assert.equal(nameNow(undefined), '')
})
