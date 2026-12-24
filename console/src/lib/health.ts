import type { NodeKind } from './api.ts'

export type Zone = 'ok' | 'warn' | 'bad'
/** The light for each. */
export const LIGHT = { ok: 'green', warn: 'amber', bad: 'red' } as const satisfies Record<Zone, string>
export type Handling = { errorRate: number; p95: number }

// How slow is too slow depends on what it is: a cache answering in 50 ms is struggling, an API is not.
// [yellow from, red from], in milliseconds of p95.
const LATENCY: Partial<Record<NodeKind, [number, number]>> = {
  service: [500, 2000],
  gateway: [500, 2000],
  frontend: [1000, 3000],
  database: [100, 500],
  cache: [20, 100],
  external: [1000, 3000],
  // A broker's topic is judged by its errors only: consumers read on their own schedule.
}
const ERRORS: [number, number] = [0.01, 0.05]

/**
 * Green, yellow or red for how a node handles its requests, and the reasons when it is not green. A service with an
 * Apdex target of its own is held to that: yellow past it, red past four times it, as Apdex counts them.
 */
export function zoneOf(kind: NodeKind, h: Handling, target?: number): { zone: Zone; reasons: string[] } {
  const reasons: string[] = []
  let zone: Zone = 'ok'
  const worse = (z: Zone) => {
    if (z === 'bad' || (z === 'warn' && zone === 'ok')) zone = z
  }
  if (h.errorRate >= ERRORS[1]) (worse('bad'), reasons.push(`${(h.errorRate * 100).toFixed(1)}% of requests fail (red from ${ERRORS[1] * 100}%)`))
  else if (h.errorRate >= ERRORS[0]) (worse('warn'), reasons.push(`${(h.errorRate * 100).toFixed(1)}% of requests fail (yellow from ${ERRORS[0] * 100}%)`))
  const limits = target ? [target, 4 * target] as const : LATENCY[kind]
  if (limits) {
    if (h.p95 >= limits[1]) (worse('bad'), reasons.push(`p95 ${Math.round(h.p95)} ms (red from ${limits[1]} ms for a ${kind})`))
    else if (h.p95 >= limits[0]) (worse('warn'), reasons.push(`p95 ${Math.round(h.p95)} ms (yellow from ${limits[0]} ms for a ${kind})`))
  }
  return { zone, reasons }
}

/**
 * Dots on a call line: more, and faster, as traffic grows, on a log scale so a trickle and a flood both read.
 * About 1 dot at a call a minute, 5 at 15 a minute, 10 at 10 a second, 12 at most.
 */
export function dotsFor(perSecond: number) {
  const level = Math.log10(1 + perSecond * 60)
  return { dots: Math.max(1, Math.min(12, Math.round(1 + 3 * level))), seconds: Math.max(1.2, Math.min(5, 4.8 - 1.1 * level)) }
}
