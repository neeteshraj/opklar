// How long this server keeps each kind of data, in days: set by its owner, applied to ClickHouse, and as far
// back as an answer goes. Each replica keeps a copy, refreshed from Redis every minute.
import { DAY, keptWindow } from './http.ts'

export type Retention = { traces: number; logs: number; exceptions: number; metrics: number; events: number | null }
export const RETENTION_DEFAULTS: Retention = { traces: 15, logs: 15, exceptions: 15, metrics: 30, events: null }

let current: Retention = RETENTION_DEFAULTS
export const retention = () => current
export const setRetentionCache = (r: Retention) => {
  current = r
}

/** Service charts read per-minute rollups of spans, kept as long as the longer of traces and metrics. */
export const rollupDays = () => Math.max(current.traces, current.metrics)

/** A window on a kind of data, no longer than this server keeps it. */
export const retainedWindow = (kind: 'traces' | 'logs' | 'exceptions' | 'metrics' | 'rollups', fallback: number) =>
  keptWindow(fallback, () => (kind === 'rollups' ? rollupDays() : current[kind]) * DAY)
