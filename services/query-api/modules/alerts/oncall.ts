// On-call: who is on call by a rotation, and routes that send alerts to them (and to channels) by severity and
// service, escalating to the next person when nobody acknowledges in time. Pure functions; the evaluator uses them.
import { z } from 'zod'
import { type Channel, channelSchema, type Rule, type State } from './schema.ts'

export const SEVERITIES = ['critical', 'warning', 'info'] as const
export type Severity = (typeof SEVERITIES)[number]

export const scheduleSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  /** In rotation order: each takes a turn, then the first again. */
  members: z.array(z.email().max(254)).min(1).max(50),
  rotation: z.enum(['daily', 'weekly']),
  /** The hand-off, in UTC: the hour of the day, and (weekly) the first turn's date. */
  handoff_hour: z.number().int().min(0).max(23).default(9),
  start: z.iso.date(),
  /** Someone else for a while: a swap, cover for a day off. The latest added wins where two overlap. */
  overrides: z
    .array(
      z
        .strictObject({ who: z.email().max(254), from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }), reason: z.string().trim().max(200).default('') })
        .refine((o) => Date.parse(o.to) > Date.parse(o.from), { path: ['to'], message: 'must be after the start' })
        .refine((o) => Date.parse(o.to) - Date.parse(o.from) <= 31 * 86_400_000, { path: ['to'], message: 'an override is at most 31 days' }),
    )
    .max(50)
    .default([]),
})
export type ScheduleSpec = z.infer<typeof scheduleSchema>
export type Schedule = ScheduleSpec & { id: string }

export const routeSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  /** Lower is checked first. */
  position: z.number().int().min(0).max(10_000).default(0),
  /** Empty matches every severity, or every service. */
  severities: z.array(z.enum(SEVERITIES)).max(3).default([]),
  services: z.array(z.string().min(1).max(256)).max(50).default([]),
  /** Who is on call on this schedule gets the alert by email. */
  schedule_id: z.string().max(64).nullable().default(null),
  channels: z.array(channelSchema).max(10).default([]),
  /** Still firing and not acknowledged after this long: the next person on the schedule is told too. */
  escalate_after_minutes: z.number().int().min(1).max(24 * 60).nullable().default(null),
  /** Keep checking the routes after this one matches. */
  continue: z.boolean().default(false),
})
export type RouteSpec = z.infer<typeof routeSchema>
export type Route = RouteSpec & { id: string }

const DAY = 24 * 3600_000

/** Who the rotation puts on call at `at`, the next in turn, and when they hand over (overrides aside). */
function rotationAt(s: ScheduleSpec, at: number) {
  const period = s.rotation === 'daily' ? DAY : 7 * DAY
  const first = Date.parse(`${s.start}T${String(s.handoff_hour).padStart(2, '0')}:00:00Z`)
  const turns = Math.floor((at - first) / period)
  const n = s.members.length
  const index = ((turns % n) + n) % n
  return { current: s.members[index]!, next: s.members[(index + 1) % n]!, until: first + (turns + 1) * period }
}

/** The override in force at `at`: the latest added where two overlap. */
const overrideAt = (s: ScheduleSpec, at: number) => [...(s.overrides ?? [])].reverse().find((o) => Date.parse(o.from) <= at && at < Date.parse(o.to))

/**
 * Who is on call at `at`, who is next, and when that changes: the rotation, unless an override puts someone
 * else on; then they are on until the override or the shift ends, whichever is first.
 */
export function onCall(s: ScheduleSpec, at = Date.now()) {
  const r = rotationAt(s, at)
  const o = overrideAt(s, at)
  if (!o) {
    // An override starting before the hand-over takes over then.
    const soon = (s.overrides ?? []).filter((x) => Date.parse(x.from) > at && Date.parse(x.from) < r.until).sort((a, b) => Date.parse(a.from) - Date.parse(b.from))[0]
    if (soon) return { current: r.current, next: soon.who, until: new Date(soon.from).toISOString(), override: null }
    return { current: r.current, next: r.next, until: new Date(r.until).toISOString(), override: null }
  }
  const until = Math.min(Date.parse(o.to), r.until)
  // Whoever is on when this ends: the rotation (or another override) at that moment.
  const after = overrideAt(s, until)?.who ?? rotationAt(s, until).current
  return { current: o.who, next: after === o.who ? r.next : after, until: new Date(until).toISOString(), override: { reason: o.reason, standing_in_for: r.current } }
}

/** The services an alert is about: those its query names, and those its breaches came from. */
export function servicesOf(rule: Rule, state: Pick<State, 'breaches'>) {
  // Most queries name a list of services, a profiles one a single service.
  const out = new Set<string>([('service' in rule.query && rule.query.service) || []].flat())
  for (const b of state.breaches) if (b.labels.service) out.add(b.labels.service)
  return out
}

/** The routes an alert takes, in order: each that matches, until one that does not continue. */
export function matchingRoutes(routes: Route[], rule: Rule & { severity?: Severity }, state: Pick<State, 'breaches'>): Route[] {
  const severity = rule.severity ?? 'warning'
  const services = servicesOf(rule, state)
  const out: Route[] = []
  for (const r of [...routes].sort((a, b) => a.position - b.position)) {
    if (r.severities.length && !r.severities.includes(severity)) continue
    if (r.services.length && !r.services.some((s) => services.has(s))) continue
    out.push(r)
    if (!r.continue) break
  }
  return out
}

/** Channels for a notification: the rule's own, each matched route's, and an email to whoever is on call. Duplicates removed. */
export function targets(rule: Rule, routes: Route[], schedules: Map<string, ScheduleSpec>, at = Date.now()): Channel[] {
  const all: Channel[] = [...rule.channels]
  for (const r of routes) {
    all.push(...r.channels)
    const s = r.schedule_id ? schedules.get(r.schedule_id) : undefined
    if (s) all.push({ type: 'email', to: [onCall(s, at).current] })
  }
  const seen = new Set<string>()
  return all.filter((c) => {
    const key = JSON.stringify(c)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Who to tell when a firing alert has gone unacknowledged too long: the next person on each matched route's
 * schedule whose wait is over. Empty when acknowledged, already escalated, or no route escalates yet.
 */
export function escalations(routes: Route[], schedules: Map<string, ScheduleSpec>, state: State, at = Date.now()): Channel[] {
  if (state.state !== 'firing' || state.acked_at || state.escalated) return []
  const firingFor = at - Date.parse(state.since)
  const out: Channel[] = []
  for (const r of routes) {
    const s = r.schedule_id ? schedules.get(r.schedule_id) : undefined
    if (!s || r.escalate_after_minutes === null || firingFor < r.escalate_after_minutes * 60_000) continue
    const who = onCall(s, at)
    if (who.next !== who.current) out.push({ type: 'email', to: [who.next] })
  }
  return out
}
