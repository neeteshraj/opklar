// What an SLO promises and how it stands, the way one would say it. No React here: tested on its own.
import type { Tone } from '../components/kit.tsx'
import { compact, duration, roughly } from '../lib/format.ts'

export type SloSpec = { name: string; description: string; service: string; kind: 'availability' | 'latency' | 'uptime'; threshold_ms?: number; check_id?: string; objective: number; window_days: number }
export type Status = 'healthy' | 'at risk' | 'burning fast' | 'breached' | 'no data'
export type Slo = SloSpec & {
  id: string
  /** An uptime SLO's check; null once it is deleted. */
  check?: { id: string; name: string; url: string; interval_seconds: number } | null
  sli: number | null
  total: number
  bad: number
  remaining: number | null
  burn_1h: number | null
  burn_6h: number | null
  status: Status
}

export const DAY = 86_400_000

/** 0.999 as "99.9%", keeping the nines that matter. */
export const nines = (v: number | null) => (v === null ? '–' : `${Number((v * 100).toFixed(v >= 0.999 || v < 0.001 ? 3 : 2))}%`)
export const days = (n: number) => (n === 1 ? '1 day' : `${n} days`)
/** The limit of a latency SLO: 500 ms, 2.5 s. */
export const within = (ms = 0) => (ms < 1000 ? `${ms}\u00a0ms` : `${ms / 1000}\u00a0s`)

/** In the order in which they need someone. `one`: said of what it is about, in the title of the list. */
export const STAND: Record<Status, { rank: number; tone: Tone; words: string; one: string }> = {
  breached: { rank: 0, tone: 'red', words: 'Not kept', one: 'has used up its budget' },
  'burning fast': { rank: 1, tone: 'red', words: 'Burning fast', one: 'burns its budget too fast' },
  'at risk': { rank: 2, tone: 'amber', words: 'At risk', one: 'is at risk' },
  'no data': { rank: 3, tone: 'grey', words: 'Not measured yet', one: '' },
  healthy: { rank: 4, tone: 'green', words: 'Kept', one: '' },
}
export const needsSomeone = (s: Slo) => STAND[s.status].rank < STAND['no data'].rank

/** What an SLO is about, by name: its service, or its uptime check. */
export const subjectOf = (s: Slo) => (s.kind === 'uptime' ? (s.check?.name ?? 'a deleted check') : s.service)

/** The promise in a few words: "99% within 500 ms, over 7 days". */
export const promiseOf = (s: SloSpec) => `${nines(s.objective)} ${s.kind === 'uptime' ? 'of checks pass' : s.kind === 'latency' ? `within ${within(s.threshold_ms)}` : 'succeed'}, over ${days(s.window_days)}`
/** The same as a sentence: "99% of requests to search finish within 500 ms, over 7 days". */
export const sentenceOf = (s: SloSpec, about: string) =>
  `${nines(s.objective)} of ${s.kind === 'uptime' ? `checks of ${about} pass` : `requests to ${about} ${s.kind === 'latency' ? `finish within ${within(s.threshold_ms)}` : 'succeed'}`}, over ${days(s.window_days)}`

/** A burn rate as one says it: 2.1, 12. At 1 the budget lasts exactly for its window. */
export const times = (burn: number) => (burn < 9.95 ? Number(burn.toFixed(1)) : Math.round(burn))
/** How fast the budget goes, after the word "burning". */
export const paceOf = (burn: number | null) => (burn === null ? '–' : burn < 0.05 ? 'not at all' : burn < 1.05 ? 'slowly enough' : `${times(burn)} times too fast`)

/** The one sentence of an SLO's page. */
export function headlineOf(s: Slo) {
  if (s.remaining === null) return 'Nothing is measured yet'
  if (s.remaining <= 0) return 'The budget is spent'
  if (s.status === 'burning fast') return `The budget burns ${times(s.burn_1h!)} times too fast`
  const left = Math.floor(s.remaining * 100)
  return `${left >= 100 ? 'All' : left < 1 ? 'Less than 1%' : `${left}%`} of the budget is left`
}
/** When the budget is gone if the last hour goes on; nothing where it lasts, or is gone already. */
export const goneIn = (s: Slo) => (s.remaining !== null && s.remaining > 0 && (s.burn_1h ?? 0) >= 1.05 ? roughly((s.remaining * s.window_days * DAY) / s.burn_1h!) : null)

/** How much was bad, and how much of it the promise allows so far: requests, or for a check the time it was down. */
export function spentOf(s: Slo) {
  const each = (s.check?.interval_seconds ?? 0) * 1000
  const print = (n: number) => (each ? duration(n * each) : compact(Math.round(n)))
  return { label: s.kind === 'uptime' ? 'Down' : s.kind === 'latency' ? 'Too slow' : 'Failed', bad: each && !s.bad ? 'Never' : print(s.bad), allowed: print(s.total * (1 - s.objective)) }
}

/** How all of them stand, for the title of the list. */
export function standingOf(all: Slo[]): { tone: Tone; words: string } | null {
  if (!all.length) return null
  const bad = all.filter(needsSomeone).sort((a, b) => STAND[a.status].rank - STAND[b.status].rank)
  if (bad[0]) return { tone: STAND[bad[0].status].tone, words: bad.length === 1 ? `${subjectOf(bad[0])} ${STAND[bad[0].status].one}` : `${bad.length} of ${all.length} need a look` }
  const silent = all.filter((s) => s.status === 'no data').length
  if (silent) return { tone: 'grey', words: silent === all.length ? 'Nothing measured yet' : `${silent} of ${all.length} not measured yet` }
  return { tone: 'green', words: all.length === 1 ? 'Kept' : `All ${all.length} are kept` }
}
