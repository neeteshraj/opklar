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

export function ago(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86_400)}d ago`
}

/** "14:03:22.481" for today, "Dec 19 14:03:22" otherwise. */
export function clock(iso: string) {
  const d = new Date(iso)
  const today = new Date().toDateString() === d.toDateString()
  const time = d.toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
  return today ? `${time}.${String(d.getMilliseconds()).padStart(3, '0')}` : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${time}`
}
