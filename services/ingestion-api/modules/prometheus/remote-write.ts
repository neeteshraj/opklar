// Prometheus remote-write: a snappy-compressed protobuf WriteRequest of time series. Each series becomes an
// OTLP metric point, so it takes the same path as any other metric from here on.
import protobuf from 'protobufjs'
import { snappyDecompress } from '../../lib/snappy.ts'

// The parts of prometheus/prompb's WriteRequest that remote-write v1 senders fill.
const root = protobuf.Root.fromJSON({
  nested: {
    WriteRequest: { fields: { timeseries: { rule: 'repeated', type: 'TimeSeries', id: 1 } } },
    TimeSeries: { fields: { labels: { rule: 'repeated', type: 'Label', id: 1 }, samples: { rule: 'repeated', type: 'Sample', id: 2 } } },
    Label: { fields: { name: { type: 'string', id: 1 }, value: { type: 'string', id: 2 } } },
    Sample: { fields: { value: { type: 'double', id: 1 }, timestamp: { type: 'int64', id: 2 } } },
  },
})
const WriteRequest = root.lookupType('WriteRequest')

type Series = { labels: { name: string; value: string }[]; samples: { value: number; timestamp: number | string }[] }
type KeyValue = { key: string; value: { stringValue: string } }

export function decodeWrite(body: Buffer): Series[] {
  const message = WriteRequest.decode(snappyDecompress(body))
  return (WriteRequest.toObject(message, { longs: String, defaults: true }) as { timeseries: Series[] }).timeseries
}

// Prometheus counters, and a histogram's or summary's parts, only ever grow: they are cumulative sums.
const CUMULATIVE = /(_total|_count|_sum|_bucket)$/

/** The series as an OTLP request: one resource per job and instance, as service.name and service.instance.id. */
export function writeToOtlp(series: Series[]) {
  const resources = new Map<string, { attributes: KeyValue[]; metrics: Map<string, { name: string; cumulative: boolean; points: object[] }> }>()
  let points = 0
  for (const s of series) {
    const labels = Object.fromEntries(s.labels.map((l) => [l.name, l.value]))
    const name = labels.__name__
    if (!name) continue
    const { __name__: _, job = 'prometheus', instance = '', ...rest } = labels
    const key = `${job}\u0000${instance}`
    const resource = resources.get(key) ?? { attributes: [{ key: 'service.name', value: { stringValue: job } }, ...(instance ? [{ key: 'service.instance.id', value: { stringValue: instance } }] : [])], metrics: new Map() }
    resources.set(key, resource)
    const metric = resource.metrics.get(name) ?? { name, cumulative: CUMULATIVE.test(name), points: [] }
    resource.metrics.set(name, metric)
    const attributes = Object.entries(rest).map(([k, v]) => ({ key: k, value: { stringValue: v } }))
    for (const sample of s.samples) {
      // NaN marks a series gone stale; it is not a value.
      if (!Number.isFinite(sample.value)) continue
      metric.points.push({ asDouble: sample.value, timeUnixNano: `${BigInt(sample.timestamp) * 1_000_000n}`, attributes })
      points++
    }
  }
  return {
    points,
    request: {
      resourceMetrics: [...resources.values()].map((r) => ({
        resource: { attributes: r.attributes },
        scopeMetrics: [
          {
            scope: { name: 'prometheus-remote-write' },
            metrics: [...r.metrics.values()].filter((m) => m.points.length).map((m) => (m.cumulative ? { name: m.name, sum: { dataPoints: m.points, aggregationTemporality: 2, isMonotonic: true } } : { name: m.name, gauge: { dataPoints: m.points } })),
          },
        ],
      })),
    },
  }
}
