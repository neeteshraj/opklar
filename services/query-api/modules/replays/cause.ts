// What put people in an incident, from what its rule watches: which sessions to show replays of, and why, in words.
import { isShare, type PanelQuery, type ReplaysQuery } from '../dashboards/schema.ts'

export type Cause =
  /** Rage and dead clicks, or errors in the page. */
  | { kind: 'replays'; q: ReplaysQuery }
  | { kind: 'exceptions'; service?: string[]; type?: string; fingerprint?: string }
  /** Requests that failed, or that took longer than `slower_ms`. */
  | { kind: 'requests'; service?: string[]; operation?: string; where?: string[]; every?: boolean; slower_ms?: number }

type Condition = { type: string; op?: string; threshold?: number }

/** For a rule's query and condition; without one (an uptime check, a deleted rule) any request that failed. */
export function causeOf(q?: PanelQuery, c?: Condition): Cause {
  if (q?.source === 'replays') return { kind: 'replays', q }
  if (q?.source === 'exceptions') return { kind: 'exceptions', service: q.service, type: q.type, fingerprint: q.fingerprint }
  if (q?.source === 'traces') {
    const slow = /^p\d/.test(q.measure) && c?.type === 'threshold' && c.op === 'above' ? c.threshold : undefined
    return { kind: 'requests', service: q.service, operation: q.operation, where: q.where, every: q.kind === 'all', slower_ms: slow }
  }
  if (q?.source === 'logs') return { kind: 'requests', service: q.service }
  if (q?.source === 'profiles') return { kind: 'requests', service: [q.service] }
  if (q?.source === 'metrics') {
    const services = (q.where ?? []).filter((w) => /^service(\.name)?:/.test(w)).map((w) => w.slice(w.indexOf(':') + 1))
    return { kind: 'requests', service: services.length ? services : undefined }
  }
  return { kind: 'requests' }
}

/** Follows "replays". `page`: some of what was thrown was thrown in the page itself, not by its requests. */
export function why(c: Cause, page = false) {
  const services = c.kind === 'replays' ? c.q.service : c.service
  const of = `${services?.length ? ` in ${services.join(', ')}` : ''}${c.kind === 'replays' && c.q.release ? ` ${c.q.release}` : ''}`
  if (c.kind === 'replays' && isShare(c.q)) return `that met an error in the page${of}`
  if (c.kind === 'replays') return `with ${c.q.kind ? `${c.q.kind} clicks` : 'rage or dead clicks'}${c.q.element ? ` on ${c.q.element}` : ''}${c.q.page ? ` at ${c.q.page}` : ''}${of}`
  if (c.kind === 'exceptions') return `${page ? 'that' : 'whose requests'} ran into ${c.fingerprint ? 'it' : `${c.type ?? 'an exception'}${of}`}`
  return `whose requests ${c.slower_ms === undefined ? 'failed' : `took over ${c.slower_ms} ms`}${of}`
}
