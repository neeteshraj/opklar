import assert from 'node:assert/strict'
import { test } from 'node:test'
import { escalations, matchingRoutes, onCall, type Route, routeSchema, scheduleSchema, targets } from './oncall.ts'
import type { Rule, State } from './schema.ts'

const weekly = scheduleSchema.parse({ name: 'Backend', members: ['ann@x.io', 'bo@x.io', 'cy@x.io'], rotation: 'weekly', handoff_hour: 9, start: '2026-12-07' })
const route = (spec: unknown, id: string): Route => ({ ...routeSchema.parse(spec), id })
const rule = { id: 'r', project: 'p', name: 'p95', severity: 'critical', channels: [{ type: 'slack', url: 'https://hooks.example/a' }], query: { source: 'traces', measure: 'p95', service: ['payments'] } } as unknown as Rule & { severity: 'critical' }
const firing = (since: string, extra: Partial<State> = {}): State => ({ state: 'firing', value: 1, breaches: [{ labels: { service: 'payments' }, value: 1 }], message: '', since, evaluated_at: since, ...extra })

test('weekly rotation hands over at the hour, and wraps', () => {
  assert.equal(onCall(weekly, Date.parse('2026-12-07T09:00:00Z')).current, 'ann@x.io')
  assert.equal(onCall(weekly, Date.parse('2026-12-14T08:59:00Z')).current, 'ann@x.io')
  const second = onCall(weekly, Date.parse('2026-12-14T09:00:00Z'))
  assert.deepEqual([second.current, second.next, second.until], ['bo@x.io', 'cy@x.io', '2026-12-21T09:00:00.000Z'])
  assert.equal(onCall(weekly, Date.parse('2026-12-28T10:00:00Z')).current, 'ann@x.io')
})

test('routes match by severity and service, in order, until one does not continue', () => {
  const routes = [
    route({ name: 'all critical', position: 0, severities: ['critical'], continue: true, schedule_id: 's' }, 'a'),
    route({ name: 'search team', position: 1, services: ['search'] }, 'b'),
    route({ name: 'payments team', position: 2, services: ['payments'], channels: [{ type: 'slack', url: 'https://hooks.example/a' }] }, 'c'),
    route({ name: 'never reached', position: 3 }, 'd'),
  ]
  const matched = matchingRoutes(routes, rule, firing('2026-12-21T10:00:00Z'))
  assert.deepEqual(matched.map((r) => r.id), ['a', 'c'])
  // A rule on profiles names one service, not a list of them.
  const cpu = { ...rule, query: { source: 'profiles', service: 'search' } } as unknown as typeof rule
  assert.deepEqual(matchingRoutes(routes, cpu, firing('2026-12-21T10:00:00Z', { breaches: [] })).map((r) => r.id), ['a', 'b'])
  // The rule's own Slack and route c's are the same: sent once. The schedule adds whoever is on call.
  const to = targets(rule, matched, new Map([['s', weekly]]), Date.parse('2026-12-21T10:00:00Z'))
  assert.deepEqual(to, [{ type: 'slack', url: 'https://hooks.example/a' }, { type: 'email', to: ['cy@x.io'] }])
})

test('escalates to the next person once the wait is over, unless acknowledged or already escalated', () => {
  const routes = [route({ name: 'r', schedule_id: 's', escalate_after_minutes: 15 }, 'a')]
  const schedules = new Map([['s', weekly]])
  const at = Date.parse('2026-12-21T10:20:00Z')
  assert.deepEqual(escalations(routes, schedules, firing('2026-12-21T10:10:00Z'), at), [])
  assert.deepEqual(escalations(routes, schedules, firing('2026-12-21T10:00:00Z'), at), [{ type: 'email', to: ['ann@x.io'] }])
  assert.deepEqual(escalations(routes, schedules, firing('2026-12-21T10:00:00Z', { acked_at: '2026-12-21T10:05:00Z' }), at), [])
  assert.deepEqual(escalations(routes, schedules, firing('2026-12-21T10:00:00Z', { escalated: true }), at), [])
})

test('overrides: cover replaces whoever the rotation puts on, until the override or the shift ends', () => {
  // Weekly from Monday 2026-12-21 09:00 UTC: ann, then bo.
  const base = scheduleSchema.parse({ name: 'ops', members: ['ann@acme.example', 'bo@acme.example'], rotation: 'weekly', start: '2026-12-21' })
  const s = { ...base, overrides: [{ who: 'cy@acme.example', from: '2026-12-23T09:00:00Z', to: '2026-12-24T09:00:00Z', reason: 'ann off' }] }
  const at = (iso: string) => onCall(s, Date.parse(iso))
  assert.deepEqual(at('2026-12-22T12:00:00Z'), { current: 'ann@acme.example', next: 'cy@acme.example', until: '2026-12-23T09:00:00.000Z', override: null })
  assert.deepEqual(at('2026-12-23T12:00:00Z'), { current: 'cy@acme.example', next: 'ann@acme.example', until: '2026-12-24T09:00:00.000Z', override: { reason: 'ann off', standing_in_for: 'ann@acme.example' } })
  assert.equal(at('2026-12-24T12:00:00Z').current, 'ann@acme.example', 'back after it')
  // Longer than the shift: on only until the hand-over, then the rotation decides again.
  const long = { ...base, overrides: [{ who: 'cy@acme.example', from: '2026-12-27T09:00:00Z', to: '2027-01-05T09:00:00Z', reason: '' }] }
  assert.equal(onCall(long, Date.parse('2026-12-27T12:00:00Z')).until, '2026-12-28T09:00:00.000Z')
  assert.equal(onCall(long, Date.parse('2026-12-29T12:00:00Z')).current, 'cy@acme.example', 'still covering bo’s week')
  assert.equal(scheduleSchema.safeParse({ ...base, overrides: [{ who: 'cy@acme.example', from: '2026-12-24T09:00:00Z', to: '2026-12-23T09:00:00Z' }] }).success, false)
})
