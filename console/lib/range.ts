export const RANGES = {
  '1h': { label: '1H', ms: 3_600_000, interval: 'minute' },
  '24h': { label: '24H', ms: 86_400_000, interval: 'hour' },
  '7d': { label: '7D', ms: 604_800_000, interval: 'hour' },
  '30d': { label: '30D', ms: 2_592_000_000, interval: 'day' },
} as const
export type RangeId = keyof typeof RANGES
export type Interval = 'minute' | 'quarter_hour' | 'hour' | 'day'
export const STEP: Record<Interval, number> = { minute: 60_000, quarter_hour: 900_000, hour: 3_600_000, day: 86_400_000 }

export const isRange = (r: string | null): r is RangeId => !!r && r in RANGES

/** The current window and the one before it, both aligned to the interval so buckets line up. */
export function windows(range: RangeId, now = Date.now(), split = false) {
  const { ms } = RANGES[range]
  // Split by a property, hourly points over a week are noise: one point a day reads better.
  const interval: Interval = split && ms >= 604_800_000 ? 'day' : RANGES[range].interval
  const step = STEP[interval]
  const to = Math.ceil(now / step) * step
  return { interval, current: { from: to - ms, to }, previous: { from: to - 2 * ms, to: to - ms } }
}

/** Every bucket start in [from, to), as the ISO strings the API returns. */
export function buckets(from: number, to: number, interval: Interval) {
  const out: string[] = []
  for (let t = Math.floor(from / STEP[interval]) * STEP[interval]; t < to; t += STEP[interval]) {
    out.push(new Date(t).toISOString().replace('.000', ''))
  }
  return out
}

/** `multiDay`: the chart spans more than a day, so hourly ticks need the day too. */
export function tickLabel(iso: string, interval: Interval, multiDay = false) {
  const d = new Date(iso)
  if (interval === 'day') return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  if (interval === 'hour' && multiDay) return d.toLocaleString(undefined, { weekday: 'short', hour: 'numeric' })
  if (interval === 'hour') return d.toLocaleString(undefined, { hour: 'numeric' })
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}
