import { z } from 'zod'

/** One span as stored. Produced by the ingestion API from OTLP, checked again by the worker. */
export const spanSchema = z.object({
  project_id: z.string().min(1).max(128),
  trace_id: z.string().regex(/^[0-9a-f]{32}$/, 'must be 16 bytes'),
  span_id: z.string().regex(/^[0-9a-f]{16}$/, 'must be 8 bytes'),
  parent_span_id: z.string().regex(/^([0-9a-f]{16})?$/, 'must be 8 bytes'),
  // Nanosecond precision, "2026-12-20 10:00:00.123456789", UTC.
  timestamp: z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{9}$/),
  duration_ns: z.number().int().nonnegative(),
  name: z.string().max(1024),
  kind: z.enum(['unspecified', 'internal', 'server', 'client', 'producer', 'consumer']),
  service: z.string().min(1).max(256),
  status_code: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  status_message: z.string(),
  attributes: z.record(z.string(), z.string()),
  resource: z.record(z.string(), z.string()),
  events: z.array(z.object({ timestamp: z.string(), name: z.string(), attributes: z.string() })),
  links: z.array(z.object({ trace_id: z.string(), span_id: z.string() })),
})
export type SpanRow = z.infer<typeof spanSchema>

// ---------- OTLP mapping ----------

export type AnyValue = {
  stringValue?: string
  boolValue?: boolean
  intValue?: string | number
  doubleValue?: number
  bytesValue?: string
  arrayValue?: { values?: AnyValue[] }
  kvlistValue?: { values?: KeyValue[] }
}
export type KeyValue = { key: string; value?: AnyValue }
type OtlpSpan = {
  traceId?: string
  spanId?: string
  parentSpanId?: string
  name?: string
  kind?: number | string
  startTimeUnixNano?: string | number
  endTimeUnixNano?: string | number
  attributes?: KeyValue[]
  events?: { timeUnixNano?: string | number; name?: string; attributes?: KeyValue[] }[]
  links?: { traceId?: string; spanId?: string }[]
  status?: { code?: number | string; message?: string }
}
export type ExportTraceRequest = {
  resourceSpans?: { resource?: { attributes?: KeyValue[] }; scopeSpans?: { scope?: { name?: string }; spans?: OtlpSpan[] }[] }[]
}

export function value(v: AnyValue | undefined): string {
  if (!v) return ''
  if (v.stringValue !== undefined) return v.stringValue
  if (v.intValue !== undefined) return String(v.intValue)
  if (v.doubleValue !== undefined) return String(v.doubleValue)
  if (v.boolValue !== undefined) return String(v.boolValue)
  if (v.bytesValue !== undefined) return v.bytesValue
  if (v.arrayValue) return JSON.stringify((v.arrayValue.values ?? []).map(value))
  if (v.kvlistValue) return JSON.stringify(flatten(v.kvlistValue.values))
  return ''
}
// Attribute values are stored as strings: one Map(String, String) column keeps every key filterable.
export const flatten = (kvs: KeyValue[] = []) => Object.fromEntries(kvs.map((kv) => [kv.key, value(kv.value)]))

/** OTLP/JSON sends ids as hex; protobuf decoding gives base64. Returns lower-case hex, or '' if absent. */
export function hexId(id: string | undefined, bytes: number): string {
  if (!id) return ''
  if (id.length === bytes * 2 && /^[0-9a-f]+$/i.test(id)) return id.toLowerCase()
  const hex = Buffer.from(id, 'base64').toString('hex')
  return /^0+$/.test(hex) ? '' : hex
}

const KINDS = ['unspecified', 'internal', 'server', 'client', 'producer', 'consumer'] as const
const kindOf = (k: number | string | undefined): SpanRow['kind'] => {
  if (typeof k === 'string') return (KINDS.find((x) => k.toLowerCase().endsWith(x)) ?? 'unspecified') as SpanRow['kind']
  return KINDS[k ?? 0] ?? 'unspecified'
}
const statusOf = (c: number | string | undefined): 0 | 1 | 2 => {
  if (typeof c === 'string') return c.endsWith('ERROR') ? 2 : c.endsWith('OK') ? 1 : 0
  return c === 2 ? 2 : c === 1 ? 1 : 0
}

/**
 * An OTLP time, or 0n when none was given. Times past 2262 do not fit ClickHouse's DateTime64(9), and are not
 * times: Go's empty time.Time, for one, arrives as a number in the year 2339.
 */
export function nanosOf(v: string | number | undefined): bigint {
  const ns = BigInt(v || 0)
  return ns > 0n && ns < 2n ** 63n ? ns : 0n
}

/** "2026-12-20 10:00:00.123456789", what ClickHouse parses into DateTime64(9) without loss. */
export function nanoTime(ns: bigint): string {
  const ms = Number(ns / 1_000_000n)
  const date = new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
  return `${date}.${String(ns % 1_000_000_000n).padStart(9, '0')}`
}

/** Spans that cannot be stored (missing ids or times) are counted as rejected with a reason. */
export function toSpanRows(projectId: string, request: ExportTraceRequest) {
  const rows: SpanRow[] = []
  const rejected: string[] = []
  for (const rs of request.resourceSpans ?? []) {
    const resource = flatten(rs.resource?.attributes)
    const service = resource['service.name'] || 'unknown_service'
    for (const ss of rs.scopeSpans ?? []) {
      for (const s of ss.spans ?? []) {
        const trace_id = hexId(s.traceId, 16)
        const span_id = hexId(s.spanId, 8)
        const start = nanosOf(s.startTimeUnixNano)
        const end = nanosOf(s.endTimeUnixNano)
        if (!trace_id || !span_id || start === 0n) {
          rejected.push('span without trace id, span id or start time')
          continue
        }
        rows.push({
          project_id: projectId,
          trace_id,
          span_id,
          parent_span_id: hexId(s.parentSpanId, 8),
          timestamp: nanoTime(start),
          duration_ns: end > start ? Number(end - start) : 0,
          name: (s.name || 'unnamed').slice(0, 1024),
          kind: kindOf(s.kind),
          service: service.slice(0, 256),
          status_code: statusOf(s.status?.code),
          status_message: (s.status?.message ?? '').slice(0, 4096),
          attributes: { ...flatten(s.attributes), ...(ss.scope?.name ? { 'otel.scope.name': ss.scope.name } : {}) },
          resource,
          events: (s.events ?? []).map((e) => ({
            timestamp: nanoTime(nanosOf(e.timeUnixNano) || start),
            name: e.name ?? '',
            attributes: JSON.stringify(flatten(e.attributes)),
          })),
          links: (s.links ?? []).map((l) => ({ trace_id: hexId(l.traceId, 16), span_id: hexId(l.spanId, 8) })),
        })
      }
    }
  }
  return { rows, rejected }
}
