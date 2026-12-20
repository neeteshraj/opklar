import { loadSync } from '@grpc/proto-loader'
import { fileURLToPath } from 'node:url'
import { TOPICS } from '../shared/event.ts'
import { type ExportMetricsRequest, type MetricRow, toMetricRows } from '../shared/metric.ts'
import type { createSignalProducer } from './signals.ts'

export const metricsDefinition = loadSync('opentelemetry/proto/collector/metrics/v1/metrics_service.proto', {
  includeDirs: [fileURLToPath(new URL('../../contracts/otlp', import.meta.url))],
  longs: String,
  enums: Number,
  bytes: String,
})
const exportMethod = (metricsDefinition['opentelemetry.proto.collector.metrics.v1.MetricsService'] as any).Export
export const decodeMetrics = (body: Buffer): unknown => exportMethod.requestDeserialize(body)
export const encodeMetricsResponse = (response: unknown): Buffer => exportMethod.responseSerialize(response)

/** OTLP metrics in, one Kafka message per data point, keyed by series so a series stays in order. */
export function createMetricIngestor(send: ReturnType<typeof createSignalProducer>, limit: number) {
  return async (projectId: string, request: ExportMetricsRequest) => {
    const rows = toMetricRows(projectId, request)
    await send<MetricRow>(projectId, rows, { topic: TOPICS.metrics, limit, unit: 'points', key: (r) => r.series })
    return { accepted: rows.length, response: {} }
  }
}
