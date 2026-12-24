// How a check's state moves with each probe: down after enough failures in a row, up again on the first pass,
// and a warning once while its certificate is close to expiry.
import type { ProbeResult } from '../../lib/probe.ts'
import type { CheckSpec, CheckState } from './schema.ts'

export type Change = 'down' | 'up' | 'cert' | 'cert_ok' | 'silent' | 'seen' | null

/** Where a check is probed from: this server, unless agents elsewhere are added. */
export const SERVER = 'server'

/** How many of a check's active locations must be failing for it to be down. */
export function needed(quorum: CheckSpec['quorum'], active: number) {
  return quorum === 'any' ? 1 : quorum === 'all' ? active : Math.floor(active / 2) + 1
}

/** How long a place may say nothing before it no longer counts: three rounds and a minute. */
const patience = (interval_seconds = 60) => 3 * interval_seconds * 1000 + 60_000

/**
 * Whether a check that was up is one nobody looks at any more: none of its places has reported for so long, though one
 * could have since `listening`. That it was up says nothing about now.
 */
export const unseen = (s: CheckState | null, interval_seconds: number, listening: number, now: number) =>
  s?.status === 'up' && !s.silent && now - Math.max(listening, Date.parse(s.last_at ?? s.since)) > patience(interval_seconds)

/**
 * Moves a check's state with one probe from one location. Each location keeps its own run of failures; the check
 * is down when enough of its active locations (those heard from within three intervals) have failed `failures`
 * times in a row, and up again when too few have. A location that stops reporting drops out of the count
 * rather than holding the check up or down.
 */
export function advance(
  prev: CheckState | null,
  location: string,
  r: ProbeResult,
  spec: Pick<CheckSpec, 'failures' | 'cert_warn_days'> & Partial<Pick<CheckSpec, 'quorum' | 'interval_seconds'>>,
  now: number,
): { state: CheckState; changes: Change[] } {
  const at = new Date(now).toISOString()
  const s: CheckState = prev ? { ...prev } : { status: 'unknown', since: at, fails: 0 }
  // States from before locations: their count was this server's.
  const locations = { ...(s.locations ?? (prev ? { [SERVER]: { fails: prev.fails, last_at: prev.last_at ?? at, last_error: prev.last_error } } : {})) }
  const mine = locations[location] ?? { fails: 0, last_at: at }
  locations[location] = r.ok ? { fails: 0, last_at: at } : { fails: mine.fails + 1, last_at: at, last_error: r.error }
  s.locations = locations
  s.last_at = at

  const active = Object.entries(locations).filter(([, l]) => now - Date.parse(l.last_at) <= patience(spec.interval_seconds))
  const failing = active.filter(([, l]) => l.fails >= spec.failures)
  const down = failing.length >= needed(spec.quorum ?? 'majority', active.length)
  s.fails = Math.max(0, ...active.map(([, l]) => l.fails))
  s.last_error = failing[0]?.[1].last_error ?? (r.ok ? undefined : r.error)

  const changes: Change[] = []
  if (s.silent) {
    s.silent = false
    changes.push('seen')
  }
  if (down && s.status !== 'down') {
    s.status = 'down'
    s.since = at
    changes.push('down')
  } else if (!down && s.status !== 'up' && active.some(([, l]) => l.fails === 0)) {
    if (s.status === 'down') changes.push('up')
    s.status = 'up'
    s.since = at
  }
  if (r.cert_expires_at && spec.cert_warn_days > 0) {
    const days = (Date.parse(r.cert_expires_at) - now) / 86_400_000
    if (days <= spec.cert_warn_days && !s.cert_warned) {
      s.cert_warned = true
      changes.push('cert')
    } else if (days > spec.cert_warn_days && s.cert_warned) {
      s.cert_warned = false
      changes.push('cert_ok')
    }
  }
  return { state: s, changes }
}

/**
 * Which changes to announce, given whether the check is inside planned maintenance. A check that goes down
 * during maintenance is held, not announced; if it is still down once the window ends, it is announced then.
 * Coming back up while held needs no announcement: nobody was told it was down.
 */
export function toAnnounce(state: CheckState, changes: Change[], maintenance: boolean): { state: CheckState; send: Change[] } {
  const s = { ...state }
  const send: Change[] = []
  for (const c of changes) {
    if (c === 'down' && maintenance) s.held = true
    else if (c === 'up' && s.held) s.held = false
    else send.push(c)
  }
  if (!maintenance && s.held && s.status === 'down') {
    send.push('down')
    s.held = false
  }
  if (s.status === 'up') s.held = false
  return { state: s, send }
}
