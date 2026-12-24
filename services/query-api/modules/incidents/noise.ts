// Alert noise: per rule, how often it fired, how briefly, whether anyone acted, and how much of the time it was
// firing; a verdict and what to change. Pure, so tested apart from the queries.
import { withUnit } from '../../../shared/metric.ts'
import type { Episode } from './episodes.ts'

/** changed: the rule was changed after its last incident, so its history says little about it now. */
export type Verdict = 'flapping' | 'ignored' | 'always' | 'noisy' | 'changed' | 'fine'
export type Percentiles = { p1: number; p50: number; p90: number; p99: number; max: number; unit?: string }
export type Condition = { type: string; op?: string; threshold?: number; window_minutes: number; reduce?: string }
export type RuleNoise = {
  rule_id: string
  incidents: number
  /** Over and done within ten minutes. */
  short: number
  median_minutes: number | null
  /** Of incidents, the share someone acknowledged or wrote about. */
  acted_share: number
  /** Of the period, the share it spent firing. */
  firing_share: number
  verdict: Verdict
  suggestion: string
  /** The change the suggestion amounts to, to apply in one step; none when it needs a person's judgement. */
  change: RuleChange | null
}
export type RuleChange = { window_minutes?: number; reduce?: 'avg'; threshold?: number; severity?: 'info'; enabled?: false }

const SHORT = 10 * 60_000
const median = (v: number[]) => {
  if (!v.length) return null
  const s = [...v].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}
// Near the whole, as shares free of errors are, two digits would say 1 for 0.996.
const round = (v: number) => (Math.abs(v) >= 100 ? Math.round(v) : Math.abs(v) >= 1 ? Math.round(v * 10) / 10 : Number(v.toPrecision(v > 0.9 ? 3 : 2)))

/**
 * One rule's noise. `acted` says whether people did anything about an incident (an ack, a note, a review).
 * `values`, for a threshold rule, is how its measure ran over the period: a threshold to suggest comes from it.
 */
export function analyse(ruleId: string, eps: Episode[], acted: (e: Episode) => boolean, period: { from: number; to: number }, condition?: Condition, values?: Percentiles | null, changedAt?: number): RuleNoise {
  const durations = eps.map((e) => Math.min(period.to, e.ended ? Date.parse(e.ended) : period.to) - Math.max(period.from, Date.parse(e.started)))
  const short = eps.filter((e) => e.ended && Date.parse(e.ended) - Date.parse(e.started) < SHORT).length
  const actedCount = eps.filter(acted).length
  const firing = durations.reduce((a, d) => a + Math.max(0, d), 0) / (period.to - period.from)
  const days = (period.to - period.from) / 86_400_000
  const n = eps.length
  const actedShare = n ? actedCount / n : 0
  const med = median(eps.filter((e) => e.ended).map((e) => (Date.parse(e.ended!) - Date.parse(e.started)) / 60_000))

  // A threshold the measure crossed about 1% of the time, in the direction the rule fires. A count is never below 0.
  const above = condition?.op !== 'below'
  const edge = above ? 'p99' : 'p1'
  const suggested = condition?.type === 'threshold' && values && (above || values.p1 !== 0) ? round(values[edge]) : null
  const u = (v: number) => withUnit(v, values?.unit ?? '')
  const thresholdHint =
    suggested !== null && condition?.threshold !== undefined && (above ? suggested > condition.threshold : suggested < condition.threshold)
      ? ` Over this period the measure's ${edge} was ${u(suggested)} and its median ${u(round(values!.p50))}: a threshold of ${u(suggested)} (now ${u(condition.threshold)}) would fire about 1% of the time.`
      : ''

  let verdict: Verdict = 'fine'
  let suggestion = 'Nothing to change.'
  let change: RuleChange | null = null
  const better = thresholdHint ? { threshold: suggested! } : null
  const lastStart = Math.max(...eps.map((e) => Date.parse(e.started)))
  if (n === 0) suggestion = 'It did not fire in this period.'
  else if (changedAt && changedAt > lastStart && eps.every((e) => e.ended)) {
    verdict = 'changed'
    suggestion = `Changed on ${new Date(changedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}, after its last incident: its ${n} incident${n === 1 ? '' : 's'} came from earlier settings. Look again once it has fired under the new ones.`
  } else if (firing >= 0.5) {
    verdict = 'always'
    suggestion = `It was firing ${Math.round(firing * 100)}% of the time, so it says little when it fires.${thresholdHint || ` ${above ? 'Raise' : 'Lower'} its threshold, or turn it off.`}`
    change = better ?? { enabled: false }
  } else if (n >= 4 && short / n >= 0.5) {
    verdict = 'flapping'
    const now = condition?.window_minutes ?? 5
    const longer = Math.max(15, now * 3)
    change = condition?.type === 'threshold' ? { window_minutes: longer, ...(condition.reduce === 'max' || condition.reduce === 'last' ? { reduce: 'avg' as const } : {}) } : null
    suggestion = `${short} of ${n} incidents were over within ten minutes. Judge it over a longer window, ${longer} minutes instead of ${now}${condition?.reduce === 'max' || condition?.reduce === 'last' ? `, by its average rather than its ${condition.reduce}` : ''}.${thresholdHint}`
  } else if (n >= 3 && actedShare < 0.2) {
    verdict = 'ignored'
    change = { severity: 'info' }
    suggestion = `Nobody acknowledged or wrote about ${n - actedCount} of its ${n} incidents. If it does not need anyone, lower its severity to info, send it to a channel instead of paging, or delete it.${thresholdHint}`
  } else if (n / days >= 1) {
    verdict = 'noisy'
    suggestion = `It fired ${n} times in ${Math.round(days)} days.${thresholdHint || ' Check that every firing needed someone.'}`
    change = better
  }
  return { rule_id: ruleId, incidents: n, short, median_minutes: med === null ? null : Math.round(med * 10) / 10, acted_share: Math.round(actedShare * 100) / 100, firing_share: Math.round(firing * 1000) / 1000, verdict, suggestion, change }
}

const RANK: Record<Verdict, number> = { always: 0, flapping: 1, ignored: 2, noisy: 3, changed: 4, fine: 5 }
/** Noisiest first: by verdict, then by how many incidents. */
export const byNoise = (a: RuleNoise, b: RuleNoise) => RANK[a.verdict] - RANK[b.verdict] || b.incidents - a.incidents
