import { fromRoot } from '../../../shared/paths.ts'
import { loadSync } from '@grpc/proto-loader'

export const metricsDefinition = loadSync('opentelemetry/proto/collector/metrics/v1/metrics_service.proto', {
  includeDirs: [fromRoot('contracts/otlp')],
  longs: String,
  enums: Number,
  bytes: String,
})
const exportMethod = (metricsDefinition['opentelemetry.proto.collector.metrics.v1.MetricsService'] as any).Export
export const decodeMetrics = (body: Buffer): unknown => exportMethod.requestDeserialize(body)
export const encodeMetricsResponse = (response: unknown): Buffer => exportMethod.responseSerialize(response)

