import { fromRoot } from '../../../shared/paths.ts'
import { loadSync } from '@grpc/proto-loader'

export const traceDefinition = loadSync('opentelemetry/proto/collector/trace/v1/trace_service.proto', {
  includeDirs: [fromRoot('contracts/otlp')],
  longs: String,
  enums: Number,
  bytes: String,
})
const exportMethod = (traceDefinition['opentelemetry.proto.collector.trace.v1.TraceService'] as any).Export
export const decodeTraces = (body: Buffer): unknown => exportMethod.requestDeserialize(body)
export const encodeTracesResponse = (response: unknown): Buffer => exportMethod.responseSerialize(response)

