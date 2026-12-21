import { formatTime } from './display.ts'
const nf = (o: Intl.NumberFormatOptions) => new Intl.NumberFormat('en-US', o)
const integer = nf({ maximumFractionDigits: 0 })
const decimal = nf({ maximumFractionDigits: 2 })
const compactNf = nf({ notation: 'compact', maximumSignificantDigits: 3 })
const pct = nf({ style: 'percent', maximumFractionDigits: 2 })
const signedPct = nf({ style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' })

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
export const fmt = (v: number | null | undefined) => (!isNum(v) ? '–' : Number.isInteger(v) ? integer.format(v) : decimal.format(v))
export const compact = (v: number | null | undefined) => (!isNum(v) ? '–' : Math.abs(v) < 10_000 ? fmt(v) : compactNf.format(v))
export const percent = (v: number | null | undefined) => (!isNum(v) ? '–' : pct.format(v))
export const signedPercent = (v: number | null | undefined) => (!isNum(v) ? '–' : signedPct.format(v))

/** Milliseconds the way engineers read them: 840µs, 12.4ms, 1.32s, 2m 05s. */
export function duration(ms: number | null | undefined) {
  if (!isNum(ms)) return '–'
  if (ms < 1) return `${Math.round(ms * 1000)}µs`
  if (ms < 100) return `${ms.toFixed(ms < 10 ? 2 : 1)}ms`
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)}s`
  return `${Math.floor(ms / 60_000)}m ${String(Math.round((ms % 60_000) / 1000)).padStart(2, '0')}s`
}

export const rate = (perSecond: number | null | undefined) => (!isNum(perSecond) ? '–' : perSecond >= 1 ? `${decimal.format(perSecond)}/s` : `${decimal.format(perSecond * 60)}/min`)

let relative = true
/** Times in tables and lists read "3m ago" (the default), or as the clock time: a preference. */
export const setRelativeTimes = (on: boolean) => {
  relative = on
}

export function ago(iso: string) {
  if (!relative) return clock(iso)
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86_400)}d ago`
}

/** "14:03:22.481" for today, "Dec 19 14:03:22" otherwise, in the person's time zone and clock. */
export function clock(iso: string) {
  const d = new Date(iso)
  const day = (t: Date) => formatTime(t, { year: 'numeric', month: 'numeric', day: 'numeric' })
  const time = (ms: boolean) => formatTime(d, { hour: '2-digit', minute: '2-digit', second: '2-digit', ...(ms && { fractionalSecondDigits: 3 }) })
  // Milliseconds sit inside the time, before any AM/PM: "01:38:04.681 PM".
  return day(new Date()) === day(d) ? time(true) : `${formatTime(d, { month: 'short', day: 'numeric' })} ${time(false)}`
}

const BYTES = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
export function bytes(v: number | null | undefined) {
  if (!isNum(v)) return '–'
  let i = 0
  while (Math.abs(v) >= 1024 && i < BYTES.length - 1) {
    v /= 1024
    i++
  }
  return `${decimal.format(v)} ${BYTES[i]}`
}

/** How to print a metric's values, from its OpenTelemetry unit (UCUM) and the aggregation shown. */
export function metricFormat(unit: string, agg: string): (v: number | null | undefined) => string {
  if (agg === 'rate' || unit.endsWith('/s')) return rate
  if (unit === 's') return (v) => duration(isNum(v) ? v * 1000 : v)
  if (unit === 'ms') return duration
  if (unit === 'us') return (v) => duration(isNum(v) ? v / 1000 : v)
  if (unit === 'By') return bytes
  if (unit === '1') return percent
  if (unit === '%') return (v) => (isNum(v) ? `${decimal.format(v)}%` : '–')
  return compact
}

/** The colour of each log level, everywhere logs are drawn. */
export const LEVEL_COLOR: Record<string, string> = {
  fatal: 'var(--s6)',
  error: 'var(--error)',
  warn: 'var(--warn)',
  info: 'var(--s1)',
  debug: 'var(--faint)',
  trace: 'var(--faint)',
  unknown: 'var(--input)',
}

/**
 * Apdex on the usual scale: 0.94 and up excellent, 0.85 good, 0.7 fair, 0.5 poor, below that unacceptable.
 * Returns the score as text, its rating, and a text-colour class.
 */
export function apdexOf(v: number | null | undefined): { text: string; rating: string; tone: string } {
  if (v === null || v === undefined) return { text: '–', rating: 'no requests', tone: 'text-faint' }
  const text = v.toFixed(2)
  if (v >= 0.94) return { text, rating: 'excellent', tone: 'text-ok' }
  if (v >= 0.85) return { text, rating: 'good', tone: 'text-ok' }
  if (v >= 0.7) return { text, rating: 'fair', tone: 'text-warn' }
  if (v >= 0.5) return { text, rating: 'poor', tone: 'text-error' }
  return { text, rating: 'unacceptable', tone: 'text-error' }
}
