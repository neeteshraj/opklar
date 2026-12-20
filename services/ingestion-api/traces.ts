import { loadSync } from '@grpc/proto-loader'
import { fileURLToPath } from 'node:url'
import { TOPICS } from '../shared/event.ts'
import { type ExportTraceRequest, type SpanRow, toSpanRows } from '../shared/span.ts'
import type { createSignalProducer } from './signals.ts'

export const traceDefinition = loadSync('opentelemetry/proto/collector/trace/v1/trace_service.proto', {
  includeDirs: [fileURLToPath(new URL('../../contracts/otlp', import.meta.url))],
  longs: String,
  enums: Number,
  bytes: String,
})
const exportMethod = (traceDefinition['opentelemetry.proto.collector.trace.v1.TraceService'] as any).Export
export const decodeTraces = (body: Buffer): unknown => exportMethod.requestDeserialize(body)
export const encodeTracesResponse = (response: unknown): Buffer => exportMethod.responseSerialize(response)

/** OTLP traces in, one Kafka message per span out, keyed by trace id so a trace stays on one partition. */
export function createSpanIngestor(send: ReturnType<typeof createSignalProducer>, limit: number) {
  return async (projectId: string, request: ExportTraceRequest) => {
    const { rows, rejected } = toSpanRows(projectId, request)
    await send<SpanRow>(projectId, rows, { topic: TOPICS.spans, limit, unit: 'spans', key: (r) => r.trace_id })
    return {
      accepted: rows.length,
      rejected: rejected.length,
      // OTLP's way of saying "some of this was dropped": exporters log it and do not retry.
      response: rejected.length ? { partialSuccess: { rejectedSpans: String(rejected.length), errorMessage: rejected[0] } } : {},
    }
  }
}
