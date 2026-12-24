// Rows over time as the lines of a chart, in the shape every source answers with.
import type { Step, Window } from './http.ts'

export type Point = [number, number | null]

const STEPS = [60, 300, 900, 3600, 3 * 3600, 6 * 3600, 86_400]
/** How long a series' steps are, in seconds, and since when they are counted, in ms: the clock's own from 0, a whole window's from its start. */
export const stepsOf = (w: Window, step?: Step, steps = STEPS) =>
  step === 'whole' ? { step: Math.ceil((w.to - w.from) / 1000), origin: w.from } : { step: step ?? steps.find((s) => (w.to - w.from) / 1000 / s <= 150) ?? 86_400, origin: 0 }

/** Past this many a line keeps its gaps: nobody draws so many, and they would be megabytes of zeros. */
const MOST_BUCKETS = 20_000
/** How long after its end a bucket without a row is known to be empty: telemetry is sent in batches, and arrives a while after. */
export const LATE_MS = 30_000

/** The start of every bucket of `step` seconds in the window, in seconds, up to now. */
export function buckets(w: Window, step: number): number[] {
  const first = Math.floor(w.from / 1000 / step)
  const end = Math.ceil(Math.min(w.to, Date.now()) / 1000 / step)
  return Array.from({ length: Math.max(0, end - first) }, (_, i) => (first + i) * step)
}

/**
 * One line per label, those with most first, `max` at most. `counted` is the window of a measure that counts: a bucket
 * without a row is 0 there, once that is known, where for a percentile or a share it is no data; and what is not split
 * by anything is a line even if nothing happened.
 */
export function lines<R extends { bucket: number; label: string; key?: string; n: number }>(rows: R[], value: (r: R) => number | null, max: number, by?: string, counted?: { window: Window; step: number }) {
  const all = new Map<string, { labels: Record<string, string>; points: Map<number, number | null>; total: number }>()
  if (counted && !by) all.set('', { labels: {}, points: new Map(), total: 0 })
  for (const r of rows) {
    const key = r.key ?? r.label
    const line = all.get(key) ?? { labels: by ? { [by]: r.label } : {}, points: new Map(), total: 0 }
    line.points.set(Number(r.bucket), value(r))
    line.total += Number(r.n)
    all.set(key, line)
  }
  const times = counted ? buckets(counted.window, counted.step) : []
  const known = (t: number) => (t + counted!.step) * 1000 <= Date.now() - LATE_MS
  const sorted = [...all.values()].sort((a, b) => b.total - a.total)
  return {
    truncated: sorted.length > max,
    series: sorted.slice(0, max).map(({ labels, points }) => ({
      labels,
      points: counted && times.length <= MOST_BUCKETS ? times.map((t): Point => [t, points.get(t) ?? (known(t) ? 0 : null)]) : [...points],
    })),
  }
}

/**
 * A count of rows as a rule judges it: 0 where there were none, from the bucket `from` (in seconds) is in to the last
 * that is known at `now`. That is the last whole one with a row, or the last to end LATE_MS ago: what came after may
 * still be on its way.
 */
export function withZeros(points: Point[], from: number, now: number, step: number): Point[] {
  const rows = new Map(points.filter(([t]) => (t + step) * 1000 <= now))
  const known = Math.max(Math.floor((now - LATE_MS) / 1000 / step) * step, ([...rows.keys()].at(-1) ?? 0) + step)
  return buckets({ from: from * 1000, to: known * 1000 }, step).map((t) => [t, rows.get(t) ?? 0])
}
