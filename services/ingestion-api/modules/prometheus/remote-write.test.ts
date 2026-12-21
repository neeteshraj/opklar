import assert from 'node:assert/strict'
import { test } from 'node:test'
import protobuf from 'protobufjs'
import { toMetricRows } from '../../../shared/metric.ts'
import { snappyDecompress } from '../../lib/snappy.ts'
import { decodeWrite, writeToOtlp } from './remote-write.ts'

// Snappy without compression: the length, then literals of up to 64 KiB (tag 61: two length bytes).
function snappyLiterals(data: Uint8Array) {
  const out: number[] = []
  for (let n = data.length; ; n >>>= 7) {
    out.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0))
    if (n <= 0x7f) break
  }
  for (let i = 0; i < data.length; i += 65536) {
    const chunk = data.subarray(i, i + 65536)
    out.push(61 << 2, (chunk.length - 1) & 0xff, (chunk.length - 1) >>> 8, ...chunk)
  }
  return Buffer.from(out)
}

test('snappy: literals and copies, including a copy that overlaps what it repeats', () => {
  assert.equal(snappyDecompress(Buffer.from([12, 0x08, 0x61, 0x62, 0x63, 0x15, 0x03])).toString(), 'abcabcabcabc')
  assert.equal(snappyDecompress(snappyLiterals(Buffer.from('x'.repeat(70_000)))).length, 70_000)
  assert.throws(() => snappyDecompress(Buffer.from([5, 0x15, 0x03])), /out of range/)
})

test('remote-write: series become points, counters cumulative, job and instance the resource, stale NaN dropped', () => {
  const root = protobuf.Root.fromJSON({
    nested: {
      WriteRequest: { fields: { timeseries: { rule: 'repeated', type: 'TimeSeries', id: 1 } } },
      TimeSeries: { fields: { labels: { rule: 'repeated', type: 'Label', id: 1 }, samples: { rule: 'repeated', type: 'Sample', id: 2 } } },
      Label: { fields: { name: { type: 'string', id: 1 }, value: { type: 'string', id: 2 } } },
      Sample: { fields: { value: { type: 'double', id: 1 }, timestamp: { type: 'int64', id: 2 } } },
    },
  })
  const t = Date.now()
  const label = (name: string, value: string) => ({ name, value })
  const body = root.lookupType('WriteRequest').encode({
    timeseries: [
      { labels: [label('__name__', 'http_requests_total'), label('job', 'api'), label('instance', '10.0.0.1:9090'), label('code', '200')], samples: [{ value: 41, timestamp: t - 15_000 }, { value: 44, timestamp: t }] },
      { labels: [label('__name__', 'process_resident_memory_bytes'), label('job', 'api'), label('instance', '10.0.0.1:9090')], samples: [{ value: 5e7, timestamp: t }, { value: Number.NaN, timestamp: t }] },
    ],
  }).finish()
  const series = decodeWrite(snappyLiterals(body))
  const { request, points } = writeToOtlp(series)
  assert.equal(points, 3)
  const rows = toMetricRows('p', request as never)
  const counter = rows.filter((r) => r.metric === 'http_requests_total')
  assert.deepEqual([counter.length, counter[0]!.service, counter[0]!.attributes.code, counter[0]!.is_monotonic], [2, 'api', '200', true])
  const gauge = rows.find((r) => r.metric === 'process_resident_memory_bytes')!
  assert.deepEqual([gauge.type, gauge.value, gauge.resource['service.instance.id']], ['gauge', 5e7, '10.0.0.1:9090'])
})
