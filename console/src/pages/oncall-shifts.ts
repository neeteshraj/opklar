// Who is on call when, worked out as the server does it (query-api/modules/alerts/oncall.ts), and which routes an
// alert takes. No React here: tested on its own.
import { capital, or } from '../components/alert-words.ts'
import type { AlertChannel, AlertRule, Severity } from '../lib/api.ts'

/** Someone else on call for a while: a swap, or cover for a day off. */
export type Override = { who: string; from: string; to: string; reason: string }
export type ScheduleSpec = { name: string; members: string[]; rotation: 'daily' | 'weekly'; handoff_hour: number; start: string; overrides?: Override[] }
export type Schedule = ScheduleSpec & { id: string; calendar: boolean; now: { current: string; next: string; until: string; override: { reason: string; standing_in_for: string } | null } }
export type RouteSpec = { name: string; position: number; severities: Severity[]; services: string[]; schedule_id: string | null; channels: AlertChannel[]; escalate_after_minutes: number | null; continue: boolean }
export type Route = RouteSpec & { id: string }
export type Oncall = { schedules: Schedule[]; routes: Route[] }

export const BLANK_SCHEDULE: ScheduleSpec = { name: '', members: [], rotation: 'weekly', handoff_hour: 9, start: new Date().toISOString().slice(0, 10) }
export const BLANK_ROUTE: RouteSpec = { name: '', position: 0, severities: [], services: [], schedule_id: null, channels: [], escalate_after_minutes: null, continue: false }
/** The schedule as saved: its own settings, without what the server adds (its id, who is on now). */
export const specOf = (s: Schedule): ScheduleSpec => ({ name: s.name, members: s.members, rotation: s.rotation, handoff_hour: s.handoff_hour, start: s.start, overrides: s.overrides ?? [] })

const DAY = 86_400_000
/** Someone's turn, or the part of it that nobody covers; `instead` is whom they stand in for. */
export type Shift = { who: string; from: number; to: number; instead?: string; reason?: string }

/** The shifts of a schedule between two times, the one that is on at the first of them included. */
export function shiftsOf(s: ScheduleSpec, from: number, to: number): Shift[] {
  const period = s.rotation === 'daily' ? DAY : 7 * DAY
  const first = Date.parse(`${s.start}T${String(s.handoff_hour).padStart(2, '0')}:00:00Z`)
  const turn = (t: number) => Math.floor((t - first) / period)
  const n = s.members.length
  const covers = s.overrides ?? []
  const starts = new Set(covers.flatMap((o) => [Date.parse(o.from), Date.parse(o.to)]).filter((t) => t > from && t < to))
  for (let t = first + turn(from) * period; t < to; t += period) starts.add(t)
  const out: Shift[] = []
  for (const start of [...starts].sort((a, b) => a - b)) {
    const at = Math.max(start, from)
    const own = s.members[((turn(at) % n) + n) % n]!
    // The latest added wins where two overlap.
    const cover = covers.findLast((o) => Date.parse(o.from) <= at && at < Date.parse(o.to))
    const shift = { who: cover?.who ?? own, from: start, to: first + (turn(at) + 1) * period, ...(cover && { instead: own, reason: cover.reason }) }
    const last = out.at(-1)
    if (last) last.to = start
    if (last && last.who === shift.who && last.instead === shift.instead) last.to = shift.to
    else out.push(shift)
  }
  return out
}

/**
 * The services an alert is about, as the routes ask: those it watches, and those that broke it. Undefined for one that
 * watches every service on its own and is quiet: it may come to be about any.
 */
export function aboutOf({ query: q, condition: c, state }: Pick<AlertRule, 'query' | 'condition'> & { state?: AlertRule['state'] }): string[] | undefined {
  const watched = 'service' in q ? [q.service || []].flat() : []
  const broke = state?.state === 'firing' ? state.breaches.flatMap((b) => b.labels.service ?? []) : []
  if (watched.length || broke.length) return [...watched, ...broke]
  return [q.group_by ?? []].flat().includes('service') || c.type === 'deploy' ? undefined : []
}

/**
 * The routes an alert takes, in order: each that matches, until one that does not go on. Without `services`, before one
 * knows which service it will be about, those for some services may be taken, and end nothing.
 */
export function routesFor(routes: Route[], severity: Severity, services?: string[]): Route[] {
  const out: Route[] = []
  for (const r of routes) {
    if ((r.severities.length && !r.severities.includes(severity)) || (services && r.services.length && !r.services.some((s) => services.includes(s)))) continue
    out.push(r)
    if (!r.continue && (services || !r.services.length)) break
  }
  return out
}

/** Which alerts a route takes: "Critical, from any service", "Every alert from orders-db". */
export function takesOf({ severities, services }: Pick<RouteSpec, 'severities' | 'services'>) {
  const from = `from ${services.length ? or(services) : 'any service'}`
  return severities.length ? `${capital(or(severities))}, ${from}` : services.length ? `Every alert ${from}` : 'Every alert'
}
