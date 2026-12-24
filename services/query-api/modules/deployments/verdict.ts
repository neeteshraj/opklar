// Deploys as one list, found in the traces or reported by CI, and whether each made its service better or worse: the
// error rate and p95 latency of the half hour after, held against the half hour before. Pure, so both are tested apart
// from the queries.
import type { Found, Reported } from './repository.ts'

export type Window = { calls: number; errors: number; p95_ms: number | null }
export type Verdict = 'watching' | 'quiet' | 'worse' | 'better' | 'same'

/** How long after a deploy it is judged on. */
export const SETTLE_MS = 30 * 60_000
const DAY = 24 * 60 * 60_000
/** Fewer calls than this on either side say nothing either way. */
const MIN_CALLS = 30

/** `back`: an old version again, in the place of one that ran after it. */
export type Deploy = { service: string; version: string; at: number; source: 'detected' | 'reported'; last?: string; back?: true } & Partial<Omit<Reported, 'at'>>

/**
 * What was found and what CI reported, newest first. A report wins over the find it tells of: its time is when CI
 * deployed, and it brings the commit, link and environment. The first call follows it within minutes, on a quiet
 * service within the day; CI may also report up to an hour late. Of finds in several environments it tells of the one
 * in its own; CI may call it by another name than the spans do.
 */
export function joined(found: Found[], reported: Reported[]): Deploy[] {
  const all: Deploy[] = found.map(({ service, environment, version, at, last, back }) => ({ service, version, at, source: 'detected', last: new Date(last).toISOString(), ...(environment && { environment }), ...(back && { back: true }) }))
  for (const r of reported) {
    const at = Date.parse(r.at)
    const off = (d: Deploy) => Math.abs(d.at - at) + (r.environment && d.environment && d.environment !== r.environment ? DAY : 0)
    const its = all.filter((d) => d.service === r.service && d.version === r.version && d.source === 'detected' && d.at > at - 60 * 60_000 && d.at < at + DAY).sort((a, b) => off(a) - off(b))[0]
    if (its) Object.assign(its, r, { at, source: 'reported', environment: r.environment || its.environment })
    else all.push({ ...r, at, source: 'reported' })
  }
  return all.sort((a, b) => b.at - a.at)
}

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
