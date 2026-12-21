import { z } from 'zod'

// The global time range, kept in the URL as ?range=1h or ?from=...&to=... (ISO).
export const PRESETS = {
  '5m': { label: 'Last 5 minutes', ms: 5 * 60_000 },
  '15m': { label: 'Last 15 minutes', ms: 15 * 60_000 },
  '1h': { label: 'Last 1 hour', ms: 3_600_000 },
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

export const iso = (t: number) => new Date(t).toISOString()
