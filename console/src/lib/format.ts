import { formatTime } from './display.ts'
const nf = (o: Intl.NumberFormatOptions) => new Intl.NumberFormat('en-US', o)
const integer = nf({ maximumFractionDigits: 0 })
const decimal = nf({ maximumFractionDigits: 2 })
const short = nf({ maximumSignificantDigits: 3 })
const compactNf = nf({ notation: 'compact', maximumSignificantDigits: 3 })
const pct = nf({ style: 'percent', maximumFractionDigits: 1 })
const pctFine = nf({ style: 'percent', maximumFractionDigits: 2 })
const signedPct = nf({ style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' })

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
export const fmt = (v: number | null | undefined) => (!isNum(v) ? '–' : Number.isInteger(v) ? integer.format(v) : decimal.format(v))
export const compact = (v: number | null | undefined) => (!isNum(v) ? '–' : Math.abs(v) < 10_000 ? fmt(v) : compactNf.format(v))
/** A number and what it counts: 1 line, 2 lines. */
export const many = (n: number, what: string) => `${compact(n)} ${what}${n === 1 ? '' : 's'}`
/** One decimal; two close to nothing and close to everything, where 0.05% and 99.95% must not be rounded away. */
export const percent = (v: number | null | undefined) => (!isNum(v) ? '–' : (v < 0.01 || v > 0.99 ? pctFine : pct).format(v))
export const signedPercent = (v: number | null | undefined) => (!isNum(v) ? '–' : signedPct.format(v))

// A number and its unit never part at the end of a line.
const unit = (n: number | string, u: string) => `${n}\u00a0${u}`

/** Milliseconds the way one says them: 840 µs, 2.4 ms, 96 ms, 1.32 s, 2 min 5 s, 3 h 20 min, 2 d 4 h. */
export function duration(ms: number | null | undefined) {
  if (!isNum(ms)) return '–'
  if (ms > 0 && ms < 1) return unit(Math.round(ms * 1000), 'µs')
  if (ms < 1000) return unit(ms < 10 ? Number(ms.toFixed(1)) : Math.round(ms), 'ms')
  if (ms < 60_000) return unit(ms < 10_000 ? (ms / 1000).toFixed(2) : (ms / 1000).toFixed(1), 's')
  const s = Math.round(ms / 1000)
  const [big, u, small, v] = s < 3600 ? [s / 60, 'min', s % 60, 's'] : s < 86_400 ? [s / 3600, 'h', (s % 3600) / 60, 'min'] : [s / 86_400, 'd', (s % 86_400) / 3600, 'h']
  return Math.floor(small) ? `${unit(Math.floor(big), u)} ${unit(Math.floor(small), v)}` : unit(Math.floor(big), u)
}

export const rate = (perSecond: number | null | undefined) => {
  if (!isNum(perSecond)) return '–'
  const [n, per] = perSecond >= 1 ? [perSecond, '/s'] : [perSecond * 60, '/min']
  return `${n < 1000 ? short.format(n) : compact(Math.round(n))}${per}`
}

let relative = true
/** Times in tables and lists read "3 min ago" (the default), or as the clock time: a preference. */
export const setRelativeTimes = (on: boolean) => {
  relative = on
}

/** A length of time in one unit, as one says it in passing: 26 min, 3 h, 2 days. */
export function roughly(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return unit(s, 's')
  if (s < 3600) return unit(Math.floor(s / 60), 'min')
  if (s < 86_400) return unit(Math.floor(s / 3600), 'h')
  const days = Math.floor(s / 86_400)
  return unit(days, days === 1 ? 'day' : 'days')
}

export const ago = (iso: string) => {
  const ms = Date.now() - Date.parse(iso)
  return !relative ? clock(iso) : ms < 5000 ? 'just now' : `${roughly(ms)} ago`
}

const DAY = 86_400_000
const TIME = { hour: '2-digit', minute: '2-digit' } as const
const ms = (t: number | string) => (typeof t === 'number' ? t : Date.parse(t))
/** The same text for any two times of one day, where the person is. */
export const dayOf = (t: number | string) => formatTime(ms(t), { year: 'numeric', month: 'numeric', day: 'numeric' })
/** "14:02" */
export const hour = (t: number | string) => formatTime(ms(t), TIME)
/** "Feb 23, 2027" */
export const dateOf = (t: number | string) => formatTime(ms(t), { dateStyle: 'medium' })
/** When something was or will be, in passing: "14:02" today, "Dec 22, 03:00" on any other day. */
export const moment = (t: number | string, now = Date.now()) => (dayOf(t) === dayOf(now) ? hour(t) : formatTime(ms(t), { month: 'short', day: 'numeric', ...TIME }))

/** When something began, as briefly as a list of messages says it: "14:02" today, then "Yesterday", then "17 Dec". */
export function when(t: number | string, now = Date.now()) {
  if (dayOf(t) === dayOf(now)) return hour(t)
  return dayOf(t) === dayOf(now - DAY) ? 'Yesterday' : formatTime(ms(t), { month: 'short', day: 'numeric' })
}

/** Until when something goes on: "09:00", "09:00 tomorrow", "09:00 on Monday", "09:00 on 17 Jan". A weekday is one still to come. */
export function until(t: number | string, now = Date.now()) {
  const ahead = ms(t) - now
  if (dayOf(t) === dayOf(now)) return hour(t)
  if (dayOf(t) === dayOf(now + DAY)) return `${hour(t)} tomorrow`
  return `${hour(t)} on ${formatTime(ms(t), ahead > 0 && ahead < 6 * DAY ? { weekday: 'long' } : { month: 'short', day: 'numeric' })}`
}
/** From when to when: "02:00 to 04:00 tomorrow". The day once, unless it ends on another. */
export const between = (from: number | string, to: number | string, now = Date.now()) => `${dayOf(from) === dayOf(to) ? hour(from) : until(from, now)} to ${until(to, now)}`

/** "14:03:22.481" for today, "Dec 19 14:03:22" otherwise, in the person's time zone and clock. */
export function clock(iso: string) {
  const d = new Date(iso)
  const time = (fine: boolean) => formatTime(d, { ...TIME, second: '2-digit', ...(fine && { fractionalSecondDigits: 3 }) })
  // Milliseconds sit inside the time, before any AM/PM: "01:38:04.681 PM".
  return dayOf(iso) === dayOf(Date.now()) ? time(true) : `${formatTime(d, { month: 'short', day: 'numeric' })} ${time(false)}`
}

const BYTES = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
export function bytes(v: number | null | undefined) {
  if (!isNum(v)) return '–'
  let i = 0
  while (Math.abs(v) >= 1024 && i < BYTES.length - 1) {
    v /= 1024
    i++
  }
  return unit(short.format(v), BYTES[i]!)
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

/** The colour of each log level where lines are counted: only what went wrong has one. */
export const LEVEL_COLOR: Record<string, string> = {
  fatal: 'var(--error)',
  error: 'var(--red)',
  warn: 'var(--amber)',
  info: 'var(--bar)',
  debug: 'var(--fill-hover)',
  trace: 'var(--fill-hover)',
  unknown: 'var(--fill-hover)',
}

/**
 * Apdex on the usual scale: 0.94 and up excellent, 0.85 good, 0.7 fair, 0.5 poor, below that unacceptable.
 * Returns the score as text, its rating, and a class for the scores that need a look.
 */
export function apdexOf(v: number | null | undefined): { text: string; rating: string; tone: string } {
  if (v === null || v === undefined) return { text: '–', rating: 'no requests', tone: '' }
  const text = v.toFixed(2)
  if (v >= 0.94) return { text, rating: 'excellent', tone: '' }
  if (v >= 0.85) return { text, rating: 'good', tone: '' }
  if (v >= 0.7) return { text, rating: 'fair', tone: 'font-medium text-warn' }
  return { text, rating: v >= 0.5 ? 'poor' : 'unacceptable', tone: 'font-semibold text-error' }
}
