// How calls to another system do, in words. No React here: tested on its own.
import type { Tone } from '../components/kit.tsx'
import { duration, percent } from '../lib/format.ts'
import { LIGHT, zoneOf } from '../lib/health.ts'

export type Kind = 'external' | 'database' | 'cache'
type Answers = { calls: number; error_rate: number; p95_ms: number }

/** What was called, by name: "unknown" is the server's word for calls that name no address. */
export const nameOf = (target: string) => (target === 'unknown' ? 'Unknown address' : target)

const RANK = { bad: 0, warn: 2, ok: 4 }
/** Whether calls to something need a look, and why: they fail, or they are slow, whichever is worse. `rank`: the worst first. */
export function troubleOf(kind: Kind, a: Answers): { tone: Tone; rank: number; wrong: 'fails' | 'slow' | null } {
  const { zone } = zoneOf(kind, { errorRate: a.error_rate, p95: a.p95_ms })
  const slow = zone !== 'ok' && zoneOf(kind, { errorRate: a.error_rate, p95: 0 }).zone !== zone
  return { tone: LIGHT[zone], rank: RANK[zone] + Number(slow), wrong: slow ? 'slow' : zone === 'ok' ? null : 'fails' }
}

type Host = Answers & { target: string }
/** Those that need a look first, then the busiest. */
export const worstFirst = <T extends Host>(all: T[]) => [...all].sort((a, b) => troubleOf('external', a).rank - troubleOf('external', b).rank || b.calls - a.calls)

/** How all of them do, for the title of the list: the worst by name, and how many more. */
export function standingOf(all: Host[]): { tone: Tone; words: string } | null {
  if (!all.length) return null
  const bad = worstFirst(all).filter((h) => troubleOf('external', h).wrong)
  const h = bad[0]
  if (!h) return { tone: 'green', words: all.length === 1 ? 'Working' : `All ${all.length} working` }
  const { tone, wrong } = troubleOf('external', h)
  const more = bad.length - 1
  return { tone, words: `${nameOf(h.target)} ${wrong === 'fails' ? `fails ${percent(h.error_rate)}` : `takes ${duration(h.p95_ms)}`}${more ? `, ${more} more ${more === 1 ? 'needs' : 'need'} a look` : ''}` }
}
