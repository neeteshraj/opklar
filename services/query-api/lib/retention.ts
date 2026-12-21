// How long this server keeps each kind of data, in days: set by its owner, applied to ClickHouse, and the limit
// on how far back a page may ask. Each replica keeps a copy, refreshed from Redis every minute.
import { DAY, windowSchema } from './http.ts'

export type Retention = { traces: number; logs: number; exceptions: number; metrics: number; events: number | null }
export const RETENTION_DEFAULTS: Retention = { traces: 15, logs: 15, exceptions: 15, metrics: 30, events: null }

let current: Retention = RETENTION_DEFAULTS
export const retention = () => current
export const setRetentionCache = (r: Retention) => {
  current = r
}

const WORDS = { traces: 'traces', logs: 'logs', exceptions: 'exceptions', metrics: 'metrics' } as const
/** Service charts read per-minute rollups of spans, kept as long as the longer of traces and metrics. */
export const rollupDays = () => Math.max(current.traces, current.metrics)

/** A window of at most what this server keeps of a kind of data, read at each request. */
export const retainedWindow = (kind: keyof typeof WORDS | 'rollups', fallback: number) =>
  windowSchema(
    fallback,
    () => (kind === 'rollups' ? rollupDays() : current[kind]) * DAY,
    () => `this server keeps ${kind === 'rollups' ? 'service history' : WORDS[kind]} for ${kind === 'rollups' ? rollupDays() : current[kind]} days`,
  )
