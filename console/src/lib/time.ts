import { z } from 'zod'

// The global time range, kept in the URL as ?range=1h or ?from=...&to=... (ISO).
export const PRESETS = {
  '5m': { label: 'Last 5 minutes', ms: 5 * 60_000 },
  '15m': { label: 'Last 15 minutes', ms: 15 * 60_000 },
  '1h': { label: 'Last hour', ms: 3_600_000 },
  '6h': { label: 'Last 6 hours', ms: 6 * 3_600_000 },
  '24h': { label: 'Last 24 hours', ms: 24 * 3_600_000 },
  '7d': { label: 'Last 7 days', ms: 7 * 86_400_000 },
  '30d': { label: 'Last 30 days', ms: 30 * 86_400_000 },
  '90d': { label: 'Last 90 days', ms: 90 * 86_400_000 },
  '1y': { label: 'Last year', ms: 365 * 86_400_000 },
} as const
export type Preset = keyof typeof PRESETS

export const timeSearch = z.object({
  range: z.enum(Object.keys(PRESETS) as [Preset, ...Preset[]]).optional().catch(undefined),
  from: z.string().optional().catch(undefined),
  to: z.string().optional().catch(undefined),
})
export type TimeSearch = z.infer<typeof timeSearch>

/** The presets no longer than `max`: what a page whose API caps its window may offer. */
export const presetsUpTo = (max: Preset = '30d') => (Object.keys(PRESETS) as Preset[]).filter((p) => PRESETS[p].ms <= PRESETS[max].ms)

/**
 * Resolves the URL's range to absolute times, rounded to the second so repeated renders share a cache key.
 * A range longer than the page's `max` (a link from a page that allows more) shrinks to it rather than fail.
 */
export function resolveRange(s: TimeSearch, fallback: Preset = '1h', max: Preset = '30d', liveNow?: number) {
  const longest = PRESETS[max].ms
  if (s.from && s.to && !Number.isNaN(Date.parse(s.from)) && !Number.isNaN(Date.parse(s.to))) {
    const to = Date.parse(s.to)
    return { from: Math.max(Date.parse(s.from), to - longest), to, label: 'Custom range', preset: null }
  }
  const wanted = s.range ?? fallback
  const preset = PRESETS[wanted].ms > longest ? max : wanted
  // Rounded to 10s: a stable window for caching. In live mode the window ends at the latest tick instead.
  const to = liveNow !== undefined ? Math.ceil(liveNow / 1000) * 1000 : Math.floor(Date.now() / 10_000) * 10_000 + 10_000
  return { from: to - PRESETS[preset].ms, to, label: PRESETS[preset].label, preset }
}

/** "Traces, logs and exceptions are kept for 15 days, metrics for 30." What is kept for good is not named. */
export function keptFor(days: Record<string, number | null>) {
  const lengths = [...new Set(Object.values(days).filter((n) => n !== null))].sort((a, b) => a - b)
  const kinds = (n: number) => new Intl.ListFormat('en-GB').format(Object.keys(days).filter((k) => days[k] === n))
  const all = lengths.map((n, i) => (i ? `${kinds(n)} for ${n}` : `${kinds(n)} are kept for ${n} days`)).join(', ')
  return `${all[0]!.toUpperCase()}${all.slice(1)}.`
}

export const iso = (t: number) => new Date(t).toISOString()

type Span = { from: number; to: number }
/** The steps of a chart over a range, in seconds since the epoch: the server counts from whole multiples of `step`. */
export function stepsOf(range: Span, step: number) {
  const first = Math.floor(range.from / 1000 / step)
  // While another range loads, the steps are still those of the last one: there may be very many of them.
  return Array.from({ length: Math.min(5000, Math.ceil(range.to / 1000 / step) - first) }, (_, i) => (first + i) * step)
}
/** Whether a step is over and lies wholly in the range. One that is cut off or still filling reads low, a drop that is none. */
export const isWhole = (t: number, step: number, range: Span, now = Date.now()) => t * 1000 >= range.from && (t + step) * 1000 <= Math.min(range.to, now)
