// What a threshold rule would have done over past data: replayed bucket by bucket, judging each moment the way
// the evaluator does (the reduce of the window's values against the threshold, any series breaching), and
// counting the firings that would have begun and how long they lasted. Pure, so tested apart from queries.

export type Point = [number, number | null]
export type BacktestCondition = { reduce: 'avg' | 'max' | 'min' | 'last' | 'sum'; window_minutes: number; op: 'above' | 'below'; threshold: number }
export type Backtest = { firings: number; short: number; firing_share: number; spans: { from: number; to: number | null }[] }

const reduce = (kind: BacktestCondition['reduce'], v: number[]) => {
  if (kind === 'last') return v.at(-1)!
  if (kind === 'max') return Math.max(...v)
  if (kind === 'min') return Math.min(...v)
  const sum = v.reduce((a, b) => a + b, 0)
  return kind === 'sum' ? sum : sum / v.length
}

/**
 * Series of [seconds, value], all at `step` seconds. Each bucket in [from, to) is a moment judged on the
 * window ending there. A firing shorter than ten minutes counts as short.
 */
export function backtest(series: Point[][], c: BacktestCondition, from: number, to: number, step: number): Backtest {
  const windowS = Math.max(step, c.window_minutes * 60)
  const times = [...new Set(series.flatMap((s) => s.map(([t]) => t)))].filter((t) => t * 1000 >= from && t * 1000 < to).sort((a, b) => a - b)
  // Each series' values in time order, with a sliding window over them: (start, end] moves forward with t.
  const indexed = series.map((s) => (s.filter(([, v]) => v !== null) as [number, number][]).sort((a, b) => a[0] - b[0]))
  const start = indexed.map(() => 0)
  const end = indexed.map(() => 0)
  const spans: { from: number; to: number | null }[] = []
  let open: { from: number; to: number | null } | null = null
  // A stretch with nothing in it ends a firing, as it does when the rule is evaluated.
  let last = 0
  const lapse = (t: number) => {
    if (open && t - last > windowS) {
      spans.push({ ...open, to: (last + windowS) * 1000 })
      open = null
    }
    last = t
  }
  for (const t of times) {
    lapse(t)
    let breaching = false
    indexed.forEach((s, i) => {
      while (end[i]! < s.length && s[end[i]!]![0] <= t) end[i]!++
      while (start[i]! < end[i]! && s[start[i]!]![0] <= t - windowS) start[i]!++
      if (breaching || start[i] === end[i]) return
      const v = reduce(c.reduce, s.slice(start[i], end[i]).map(([, x]) => x))
      if (c.op === 'above' ? v > c.threshold : v < c.threshold) breaching = true
    })
    if (breaching && !open) open = { from: t * 1000, to: null }
    else if (!breaching && open) {
      open.to = t * 1000
      spans.push(open)
      open = null
    }
  }
  lapse(to / 1000 - step)
  if (open) spans.push(open)
  const firingMs = spans.reduce((a, s) => a + ((s.to ?? to) - s.from), 0)
  return {
    firings: spans.length,
    short: spans.filter((s) => s.to !== null && s.to - s.from < 10 * 60_000).length,
    firing_share: Math.round((firingMs / (to - from)) * 1000) / 1000,
    spans: spans.slice(-200),
  }
}
