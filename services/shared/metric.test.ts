import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expToExplicit, histogramQuantile, metricSchema, seriesId, toMetricRows, withUnit } from './metric.ts'

const kv = (key: string, v: string) => ({ key, value: { stringValue: v } })

test('every point type maps to a row; series ids ignore attribute order', () => {
  const t = '1797800000000000000'
  const rows = toMetricRows('p', {
    resourceMetrics: [{
      resource: { attributes: [kv('service.name', 'checkout'), kv('k8s.pod.name', 'pod-1')] },
      scopeMetrics: [{
        metrics: [
          { name: 'db.client.connection.count', unit: '{connection}', sum: { isMonotonic: false, aggregationTemporality: 2, dataPoints: [{ timeUnixNano: t, asInt: '7', attributes: [kv('db.client.connection.state', 'used'), kv('db.client.connection.pool.name', 'main')] }] } },
          { name: 'orders', sum: { isMonotonic: true, aggregationTemporality: 'AGGREGATION_TEMPORALITY_DELTA', dataPoints: [{ timeUnixNano: t, asDouble: 3 }] } },
          { name: 'cpu', gauge: { dataPoints: [{ timeUnixNano: t, asDouble: 0.42 }] } },
          { name: 'http.server.request.duration', unit: 's', histogram: { aggregationTemporality: 2, dataPoints: [{ timeUnixNano: t, count: '10', sum: 1.5, explicitBounds: [0.1, 0.5], bucketCounts: ['6', '3', '1'] }] } },
          { name: 'rpc', summary: { dataPoints: [{ timeUnixNano: t, count: '4', sum: 2, quantileValues: [{ quantile: 0.5, value: 0.4 }, { quantile: 0.99, value: 1.1 }] }] } },
          { name: 'exp', exponentialHistogram: { aggregationTemporality: 1, dataPoints: [{ timeUnixNano: t, count: '3', scale: 0, zeroCount: '1', positive: { offset: 1, bucketCounts: ['1', '1'] } }] } },
        ],
      }],
    }],
  })
  assert.deepEqual(rows.map((r) => [r.metric, r.type, r.temporality, r.is_monotonic]), [
    ['db.client.connection.count', 'sum', 'cumulative', false],
    ['orders', 'sum', 'delta', true],
    ['cpu', 'gauge', 'unspecified', false],
    ['http.server.request.duration', 'histogram', 'cumulative', true],
    ['rpc', 'summary', 'cumulative', true],
    ['exp', 'histogram', 'delta', true],
  ])
  assert.equal(rows[0]!.value, 7)
  assert.deepEqual([rows[3]!.bucket_counts, rows[3]!.bounds], [[6, 3, 1], [0.1, 0.5]])
  assert.deepEqual(rows[4]!.quantile_values, [0.4, 1.1])
  for (const r of rows) assert.ok(metricSchema.safeParse(r).success, r.metric)
  const a = seriesId('m', 's', { x: '1', y: '2' }, { 'k8s.pod.name': 'p', 'telemetry.sdk.version': '1' })
  assert.equal(a, seriesId('m', 's', { y: '2', x: '1' }, { 'k8s.pod.name': 'p', 'telemetry.sdk.version': '2' }))
  assert.notEqual(a, seriesId('m', 's', { x: '1', y: '2' }, { 'k8s.pod.name': 'other' }))
  // The cluster receiver's objects, reported at the same moment, are series of their own.
  assert.notEqual(seriesId('k8s.deployment.desired', '', {}, { 'k8s.deployment.name': 'a', 'k8s.namespace.name': 'shop' }), seriesId('k8s.deployment.desired', '', {}, { 'k8s.deployment.name': 'b', 'k8s.namespace.name': 'shop' }))
  assert.notEqual(seriesId('k8s.node.condition_ready', '', {}, { 'k8s.node.name': 'n1' }), seriesId('k8s.node.condition_ready', '', {}, { 'k8s.node.name': 'n2' }))
  assert.notEqual(seriesId('k8s.container.restarts', '', {}, { 'k8s.pod.name': 'p', 'k8s.container.name': 'app' }), seriesId('k8s.container.restarts', '', {}, { 'k8s.pod.name': 'p', 'k8s.container.name': 'sidecar' }))
})

test('numbers sent as text, NaN where nothing was measured, and points that say they have no value', () => {
  const t = '1797800000000000000'
  const rows = toMetricRows('p', {
    resourceMetrics: [{
      scopeMetrics: [{
        metrics: [
          { name: 'text', gauge: { dataPoints: [{ timeUnixNano: t, asDouble: '1.5' }] } },
          { name: 'gone', sum: { dataPoints: [{ timeUnixNano: t, asDouble: 0, flags: 1 }] } },
          { name: 'idle', histogram: { dataPoints: [{ timeUnixNano: t, count: '0', sum: 0, min: 'NaN', max: 'Infinity', explicitBounds: ['0.5'], bucketCounts: ['0', '0'] }] } },
          { name: 'quiet', summary: { dataPoints: [{ timeUnixNano: t, count: '4', sum: 2, quantileValues: [{ quantile: 0.5, value: 'NaN' }, { quantile: 0.99, value: 1.1 }] }] } },
          { name: 'broken', gauge: { dataPoints: [{ timeUnixNano: t, asDouble: 'NaN' }] } },
          { name: 'null', gauge: { dataPoints: [{ timeUnixNano: t, asDouble: null }] } },
          { gauge: { dataPoints: [{ timeUnixNano: t, asDouble: 1 }] } },
        ],
      }],
    }],
  })
  assert.deepEqual(rows.map((r) => [r.metric, metricSchema.safeParse(r).success]), [['text', true], ['idle', true], ['quiet', true], ['broken', false], ['null', false], ['', false]])
  assert.equal(rows[0]!.value, 1.5)
  assert.deepEqual([rows[1]!.min, rows[1]!.max, rows[1]!.bounds], [null, null, [0.5]])
  assert.deepEqual([rows[2]!.count, rows[2]!.quantiles, rows[2]!.quantile_values], [4, [0.99], [1.1]])
})

test('exponential buckets become explicit bounds', () => {
  // scale 0: base 2. Offset 1, two buckets: (2,4] and (4,8], plus the zero bucket.
  assert.deepEqual(expToExplicit(0, 1, [5, 2], 1), { bounds: [0, 4], bucket_counts: [1, 5, 2] })
})

test('histogram quantiles interpolate inside the bucket', () => {
  // 10 values: 6 in (0, 0.1], 3 in (0.1, 0.5], 1 above 0.5.
  assert.equal(histogramQuantile(0.3, [0.1, 0.5], [6, 3, 1]), 0.05)
  assert.ok(Math.abs(histogramQuantile(0.75, [0.1, 0.5], [6, 3, 1])! - 0.3) < 1e-9)
  assert.equal(histogramQuantile(0.99, [0.1, 0.5], [6, 3, 1]), 0.5) // overflow bucket: its lower bound
  assert.equal(histogramQuantile(0.5, [1], [0, 0]), null)
})

test('withUnit prints values the way people read them', () => {
  assert.deepEqual(
    [withUnit(0.2461, 's'), withUnit(2.5, 's'), withUnit(209745200, 'By'), withUnit(512, 'By'), withUnit(0.125, '1'), withUnit(0.99847, '1'), withUnit(3, '{request}'), withUnit(7, 'ms'), withUnit(1.23456, 'Cel'), withUnit(4.5678, '{request}/s')],
    ['246ms', '2.5s', '200 MB', '512 B', '12.5%', '99.85%', '3', '7ms', '1.23 Cel', '4.57/s'],
  )
})
