// Whether a deploy made a service better or worse: its error rate and p95 latency in the half hour after, held
// against the half hour before. Pure, so the judgement is tested apart from the queries.

export type Window = { calls: number; errors: number; p95_ms: number | null }
export type Verdict = 'watching' | 'quiet' | 'worse' | 'better' | 'same'

/** How long after a deploy it is judged on. */
export const SETTLE_MS = 30 * 60_000
/** Fewer calls than this on either side say nothing either way. */
const MIN_CALLS = 30

const rate = (w: Window) => (w.calls ? w.errors / w.calls : 0)

/** Errors: worse when at least 1.5× and a whole point higher. Latency: worse when at least 25% and 50 ms slower. */
export function verdict(before: Window, after: Window, sinceMs: number): { verdict: Verdict; errors: Verdict; latency: Verdict } {
  if (sinceMs < SETTLE_MS) return { verdict: 'watching', errors: 'watching', latency: 'watching' }
  if (before.calls < MIN_CALLS || after.calls < MIN_CALLS) return { verdict: 'quiet', errors: 'quiet', latency: 'quiet' }
  const [rb, ra] = [rate(before), rate(after)]
  const errors: Verdict = ra >= rb * 1.5 && ra - rb >= 0.01 ? 'worse' : rb >= ra * 1.5 && rb - ra >= 0.01 ? 'better' : 'same'
  let latency: Verdict = 'same'
  if (before.p95_ms !== null && after.p95_ms !== null) {
    const [b, a] = [before.p95_ms, after.p95_ms]
    latency = a >= b * 1.25 && a - b >= 50 ? 'worse' : b >= a * 1.25 && b - a >= 50 ? 'better' : 'same'
  }
  const overall: Verdict = errors === 'worse' || latency === 'worse' ? 'worse' : errors === 'better' || latency === 'better' ? 'better' : 'same'
  return { verdict: overall, errors, latency }
}
