const nf = (o: Intl.NumberFormatOptions) => new Intl.NumberFormat('en-US', o)
const integer = nf({ maximumFractionDigits: 0 })
const decimal = nf({ maximumFractionDigits: 2 })
const compactNf = nf({ notation: 'compact', maximumSignificantDigits: 3 })
const pct = nf({ style: 'percent', maximumFractionDigits: 1 })
const signedPct = nf({ style: 'percent', maximumFractionDigits: 1, minimumFractionDigits: 1, signDisplay: 'exceptZero' })

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
export const fmt = (v: number | null | undefined) => (!isNum(v) ? '—' : Number.isInteger(v) ? integer.format(v) : decimal.format(v))
export const compact = (v: number | null | undefined) => (!isNum(v) ? '—' : Math.abs(v) < 10_000 ? fmt(v) : compactNf.format(v))
export const percent = (v: number | null | undefined) => (!isNum(v) ? '—' : pct.format(v))
export const signedPercent = (v: number | null | undefined) => (!isNum(v) ? '—' : signedPct.format(v))
export const change = (now: number, before: number) => (before ? (now - before) / Math.abs(before) : null)

export function ago(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86_400)}d ago`
}

export function duration(seconds: number) {
  if (seconds % 86_400 === 0) return `${seconds / 86_400} day${seconds === 86_400 ? '' : 's'}`
  if (seconds % 3600 === 0) return `${seconds / 3600} hour${seconds === 3600 ? '' : 's'}`
  return `${Math.round(seconds / 60)} minutes`
}
