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
 * How far apart the dots on a call line are: the busier, the closer, on a log scale so a trickle and a flood both read.
 * 96 at a call a minute, 48 at ten, 24 at a hundred, 12 from about five a second. Each is half the one before: all move
 * at one speed, so where lines share their way the dots of one fall on those of the other.
 */
export const gapFor = (perSecond: number) => Math.max(12, 96 / 2 ** Math.round(Math.log10(1 + perSecond * 60)))
