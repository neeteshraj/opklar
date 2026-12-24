import { fromRoot } from '../../../shared/paths.ts'
import { nanosOf } from '../../../shared/span.ts'
import { loadSync } from '@grpc/proto-loader'
import { createHash } from 'node:crypto'
import { type IngestResult, MAX_BATCH } from '../events/service.ts'

// One definition for OTLP/gRPC and OTLP/HTTP protobuf. camelCase fields and string int64s, like OTLP/JSON,
// so all three encodings reach toEvents() in the same shape.
export const otlpDefinition = loadSync('opentelemetry/proto/collector/logs/v1/logs_service.proto', {
  includeDirs: [fromRoot('contracts/otlp')],
  longs: String,
  enums: Number,
  bytes: String,
})
const exportMethod = (otlpDefinition['opentelemetry.proto.collector.logs.v1.LogsService'] as any).Export
export const decodeRequest = (body: Buffer): unknown => exportMethod.requestDeserialize(body)
export const encodeResponse = (response: unknown): Buffer => exportMethod.responseSerialize(response)

type AnyValue = {
  stringValue?: string
  boolValue?: boolean
  intValue?: string | number
  doubleValue?: number
  bytesValue?: string
  arrayValue?: { values?: AnyValue[] }
  kvlistValue?: { values?: KeyValue[] }
}
type KeyValue = { key: string; value?: AnyValue }
type LogRecord = {
  timeUnixNano?: string | number
  observedTimeUnixNano?: string | number
  eventName?: string
  body?: AnyValue
  attributes?: KeyValue[]
}
export type ExportLogsRequest = {
  resourceLogs?: { resource?: { attributes?: KeyValue[] }; scopeLogs?: { logRecords?: LogRecord[] }[] }[]
}

function value(v: AnyValue | undefined): unknown {
  if (!v) return null
  if (v.kvlistValue) return attributes(v.kvlistValue.values)
  if (v.arrayValue) return (v.arrayValue.values ?? []).map(value)
  if (v.intValue !== undefined) return Number(v.intValue)
  return v.stringValue ?? v.boolValue ?? v.doubleValue ?? v.bytesValue ?? null
}
const attributes = (kvs: KeyValue[] = []) => Object.fromEntries(kvs.map((kv) => [kv.key, value(kv.value)]))

const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * UUIDv8 from the mapped event, so a resent request gets the same ids whatever its encoding.
 * Two truly identical events (same name, time to the nanosecond, people and properties) count once.
 */
function contentId(event: object, nanos: bigint): string {
  const h = createHash('sha256').update(JSON.stringify([event, String(nanos)])).digest('hex')
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/**
 * Maps OTLP log records that are events (they have an event name) to Opklar events.
 *
 * - Name: `eventName`, or the `event.name` attribute used before that field existed.
 * - user_id from `user.id`; anonymous_id from `anonymous.id`, else the `device.id` resource attribute.
 * - event_id from a UUID `event.id` attribute, else derived from the content.
 * - properties: resource attributes, then record attributes, then the body (a map is merged, anything else is `body`).
 */
export function toEvents(request: ExportLogsRequest) {
  const events: object[] = []
  for (const rl of request.resourceLogs ?? []) {
    const resource = attributes(rl.resource?.attributes)
    for (const sl of rl.scopeLogs ?? []) {
      for (const record of sl.logRecords ?? []) {
        const a = attributes(record.attributes)
        const name = text(record.eventName) ?? text(a['event.name'])
        if (!name) continue
        const nanos = nanosOf(record.timeUnixNano) || nanosOf(record.observedTimeUnixNano)
        const body = value(record.body)
        const properties: Record<string, unknown> = {
          ...resource,
          ...a,
          ...(body && typeof body === 'object' && !Array.isArray(body) ? body : body !== null ? { body } : {}),
        }
        for (const mapped of ['event.name', 'event.id', 'user.id', 'anonymous.id']) delete properties[mapped]
        const event = {
          event_name: name,
          timestamp: new Date(Number(nanos / 1_000_000n)).toISOString(),
          user_id: text(a['user.id']),
          anonymous_id: text(a['anonymous.id']) ?? text(resource['device.id']),
          properties,
        }
        events.push({ event_id: UUID.test(String(a['event.id'])) ? a['event.id'] : contentId(event, nanos), ...event })
      }
    }
  }
  return events
}

/** Ingests the records that are events in batches of up to MAX_BATCH; answers why some were refused. */
export async function exportEvents(request: ExportLogsRequest, ingest: (body: unknown) => Promise<IngestResult>) {
  const events = toEvents(request)
  const refused: string[] = []
  for (let i = 0; i < events.length; i += MAX_BATCH) {
    const { rejected } = await ingest({ batch_id: crypto.randomUUID(), sent_at: new Date().toISOString(), events: events.slice(i, i + MAX_BATCH) })
    refused.push(...rejected.map((r) => r.errors.join('; ')))
  }
  return refused
}
