import { loadSync } from '@grpc/proto-loader'
import type { Redis } from 'ioredis'
import { fileURLToPath } from 'node:url'
import { TOPICS } from '../shared/event.ts'
import { type ExportTraceRequest, toSpanRows } from '../shared/span.ts'
import { IngestError, RATE_LIMIT } from './ingest.ts'

export const traceDefinition = loadSync('opentelemetry/proto/collector/trace/v1/trace_service.proto', {
  includeDirs: [fileURLToPath(new URL('../../contracts/otlp', import.meta.url))],
  longs: String,
  enums: Number,
  bytes: String,
})
const exportMethod = (traceDefinition['opentelemetry.proto.collector.trace.v1.TraceService'] as any).Export
export const decodeTraces = (body: Buffer): unknown => exportMethod.requestDeserialize(body)
export const encodeTracesResponse = (response: unknown): Buffer => exportMethod.responseSerialize(response)

type Deps = {
  redis: Pick<Redis, 'eval'>
  produce: (topic: string, messages: { key: string; value: string }[]) => Promise<unknown>
  /** Spans per second, per project. */
  rateLimit: number
  onRedisError: (err: unknown) => void
}

/** OTLP traces in, one Kafka message per span out, keyed by trace id so a trace stays on one partition. */
export function createSpanIngestor({ redis, produce, rateLimit, onRedisError }: Deps) {
  return async (projectId: string, request: ExportTraceRequest) => {
    const { rows, rejected } = toSpanRows(projectId, request)
    if (rows.length > 0) {
      let allowed = 1
      try {
        allowed = Number(await redis.eval(RATE_LIMIT, 1, `rl:spans:${projectId}`, rows.length, rateLimit))
      } catch (err) {
        onRedisError(err) // fail open, as for events
      }
      if (allowed === 0) throw new IngestError(429, `rate limit of ${rateLimit} spans/s exceeded`)
      try {
        await produce(
          TOPICS.spans,
          rows.map((r) => ({ key: `${projectId}:${r.trace_id}`, value: JSON.stringify(r) })),
        )
      } catch (err) {
        throw new IngestError(503, 'event log unavailable, retry the request', err)
      }
    }
    return {
      accepted: rows.length,
      rejected: rejected.length,
      // OTLP's way of saying "some of this was dropped": exporters log it and do not retry.
      response: rejected.length ? { partialSuccess: { rejectedSpans: String(rejected.length), errorMessage: rejected[0] } } : {},
    }
  }
}
