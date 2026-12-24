import { createHash } from 'node:crypto'
import { z } from 'zod'
import { type AnyValue, flatten, hexId, type KeyValue, nanosOf, nanoTime, value } from './span.ts'

export const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const
export type Level = (typeof LEVELS)[number] | 'unknown'

/** One log record as stored. */
export const logSchema = z.object({
  project_id: z.string().min(1).max(128),
  id: z.string().regex(/^[0-9a-f]{16}$/),
  timestamp: z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{9}$/),
  observed_timestamp: z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{9}$/),
  trace_id: z.string().regex(/^([0-9a-f]{32})?$/, 'must be 16 bytes'),
  span_id: z.string().regex(/^([0-9a-f]{16})?$/, 'must be 8 bytes'),
  level: z.enum([...LEVELS, 'unknown']),
  severity_number: z.number().int().min(0).max(24),
  severity_text: z.string().max(64),
  service: z.string().min(1).max(256),
  body: z.string(),
  event_name: z.string().max(256),
  attributes: z.record(z.string(), z.string()),
  resource: z.record(z.string(), z.string()),
  scope: z.string().max(256),
})
export type LogRow = z.infer<typeof logSchema>

type OtlpLogRecord = {
  timeUnixNano?: string | number
  observedTimeUnixNano?: string | number
  severityNumber?: number | string
  severityText?: string
  eventName?: string
  body?: AnyValue
  attributes?: KeyValue[]
  traceId?: string
  spanId?: string
}
export type ExportLogsRequest = {
  resourceLogs?: { resource?: { attributes?: KeyValue[] }; scopeLogs?: { scope?: { name?: string }; logRecords?: OtlpLogRecord[] }[] }[]
}

const SEVERITY_TEXT: Record<string, Level> = {
  trace: 'trace', debug: 'debug', info: 'info', information: 'info', notice: 'info', warn: 'warn', warning: 'warn',
  error: 'error', err: 'error', critical: 'fatal', fatal: 'fatal', panic: 'fatal', emergency: 'fatal', alert: 'fatal',
}

/** OTLP severity numbers come in bands of four (1-4 trace ... 21-24 fatal). Text is the fallback. */
export function levelOf(number: number, text: string): Level {
  if (number >= 1 && number <= 24) return LEVELS[Math.floor((number - 1) / 4)]!
  return SEVERITY_TEXT[text.trim().toLowerCase()] ?? 'unknown'
}

const BAND = { TRACE: 1, DEBUG: 5, INFO: 9, WARN: 13, ERROR: 17, FATAL: 21 } as const
/** A number, a numeric string, or the enum's name as OTLP/JSON may send it: SEVERITY_NUMBER_WARN2 is 14. */
function numberOf(n: number | string | undefined): number {
  if (typeof n === 'number') return n
  if (!n) return 0
  if (/^\d+$/.test(n)) return Number(n)
  const m = /SEVERITY_NUMBER_([A-Z]+)(\d)?$/.exec(n)
  const base = m && BAND[m[1] as keyof typeof BAND]
  return base ? base + (m[2] ? Number(m[2]) - 1 : 0) : 0
}

/** Every OTLP log record becomes a row. A record with no time takes its observed time, then the time it arrived. */
export function toLogRows(projectId: string, request: ExportLogsRequest, now = BigInt(Date.now()) * 1_000_000n): LogRow[] {
  const rows: LogRow[] = []
  for (const rl of request.resourceLogs ?? []) {
    const resource = flatten(rl.resource?.attributes)
    const named = resource['service.name']
    for (const sl of rl.scopeLogs ?? []) {
      for (const r of sl.logRecords ?? []) {
        const observed = nanosOf(r.observedTimeUnixNano) || now
        const time = nanosOf(r.timeUnixNano) || observed
        const severity = numberOf(r.severityNumber)
        const attributes = flatten(r.attributes)
        // The collector's k8s_events receiver names no service: its records are the cluster's own.
        const service = named || (attributes['k8s.event.reason'] ? 'kubernetes' : 'unknown_service')
        const row = {
          project_id: projectId,
          timestamp: nanoTime(time),
          observed_timestamp: nanoTime(observed),
          trace_id: hexId(r.traceId, 16),
          span_id: hexId(r.spanId, 8),
          level: levelOf(severity, r.severityText ?? ''),
          severity_number: severity >= 0 && severity <= 24 ? severity : 0,
          severity_text: (r.severityText ?? '').slice(0, 64),
          service: service.slice(0, 256),
          // Maps and arrays become JSON, so the body is always searchable text.
          body: value(r.body).slice(0, 65_536),
          event_name: (r.eventName || attributes['event.name'] || '').slice(0, 256),
          attributes,
          resource,
          scope: (sl.scope?.name ?? '').slice(0, 256),
        }
        // From the content, not the arrival time: a resent request produces the same ids, and the
        // table collapses the copies.
        const { observed_timestamp: _, ...content } = row
        rows.push({ id: createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16), ...row })
      }
    }
  }
  return rows
}
