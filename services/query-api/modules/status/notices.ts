// What incidents and maintenance mean for a status page right now: which are active, upcoming or past, how
// they change each component's state, and the page's overall state.
import type { Notice } from './schema.ts'
import { asOf } from '../../lib/repeat.ts'

/** Repeating maintenance as it stands at `now`: the occurrence under way or next, so it is judged as a one-off. */
const current = (notices: Notice[], now: number) => notices.map((n) => (n.kind === 'maintenance' && n.starts_at && n.ends_at ? (asOf(n as Notice & { starts_at: string; ends_at: string }, now) as Notice) : n))

export type ComponentStatus = 'up' | 'down' | 'degraded' | 'maintenance' | 'unknown'
export type Overall = 'operational' | 'degraded' | 'partial' | 'major' | 'maintenance' | 'unknown'

const PAST_DAYS = 30
const UPCOMING_DAYS = 14

export const latestStatus = (n: Notice) => [...n.updates].reverse().find((u) => u.status)?.status ?? 'investigating'

export function isActive(n: Notice, now: number) {
  if (n.kind === 'incident') return latestStatus(n) !== 'resolved'
  return Date.parse(n.starts_at!) <= now && now < Date.parse(n.ends_at!)
}

/** Sorted into what a page shows: active incidents, maintenance now or soon, and the last month's past ones. */
export function sortNotices(all: Notice[], now: number) {
  const notices = current(all, now)
  const recent = (n: Notice) => now - Date.parse(n.updates.at(-1)?.at ?? n.created_at) < PAST_DAYS * 86_400_000
  return {
    incidents: notices.filter((n) => n.kind === 'incident' && isActive(n, now)),
    maintenance: notices
      .filter((n) => n.kind === 'maintenance' && Date.parse(n.ends_at!) > now && Date.parse(n.starts_at!) - now < UPCOMING_DAYS * 86_400_000)
      .sort((a, b) => Date.parse(a.starts_at!) - Date.parse(b.starts_at!)),
    past: notices
      .filter((n) => !isActive(n, now) && recent(n) && (n.kind === 'incident' || Date.parse(n.ends_at!) <= now))
      .sort((a, b) => Date.parse(b.updates.at(-1)?.at ?? b.created_at) - Date.parse(a.updates.at(-1)?.at ?? a.created_at)),
  }
}

/**
 * A component's state: planned maintenance under way wins (failures are expected then, and the public should
 * read maintenance, not an outage); then its check down; then an open incident naming it.
 */
export function componentStatus(check: 'up' | 'down' | 'unknown', checkId: string, all: Notice[], now: number): ComponentStatus {
  const notices = current(all, now)
  const active = notices.filter((n) => n.components.includes(checkId) && isActive(n, now))
  if (active.some((n) => n.kind === 'maintenance')) return 'maintenance'
  if (check === 'down') return 'down'
  if (active.some((n) => n.kind === 'incident')) return 'degraded'
  return check
}

/** The banner: a declared major incident is a major outage even while checks pass. */
export function overallOf(components: ComponentStatus[], all: Notice[], now: number): Overall {
  const notices = current(all, now)
  const active = notices.filter((n) => isActive(n, now))
  if (active.some((n) => n.kind === 'incident' && n.impact === 'major')) return 'major'
  const known = components.filter((c) => c !== 'unknown')
  const down = known.filter((c) => c === 'down').length
  if (down) return down === known.length ? 'major' : 'partial'
  if (active.some((n) => n.kind === 'incident') || known.includes('degraded')) return 'degraded'
  if (known.includes('maintenance') || active.some((n) => n.kind === 'maintenance')) return 'maintenance'
  return known.length ? 'operational' : 'unknown'
}

/** Whether a check is inside a maintenance window now: its alerts wait. */
export const inMaintenance = (notices: Notice[], checkId: string, now: number) =>
  current(notices, now).some((n) => n.kind === 'maintenance' && n.components.includes(checkId) && isActive(n, now))
