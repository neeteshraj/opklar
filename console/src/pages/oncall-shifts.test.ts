import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AlertRule } from '../lib/api.ts'
import { aboutOf, type Route, routesFor, type ScheduleSpec, shiftsOf, takesOf } from './oncall-shifts.ts'

const at = (t: string) => Date.parse(`2026-12-${t}:00:00Z`)
const daily: ScheduleSpec = { name: 'Shop', members: ['ida', 'jonas'], rotation: 'daily', handoff_hour: 8, start: '2026-12-22', overrides: [] }
const short = (all: ReturnType<typeof shiftsOf>) => all.map((s) => `${s.who}${s.instead ? ` for ${s.instead}` : ''} ${new Date(s.from).toISOString().slice(8, 13)} ${new Date(s.to).toISOString().slice(8, 13)}`)

test('people take turns, before the first of them too', () => {
  assert.deepEqual(short(shiftsOf(daily, at('22T10'), at('24T10'))), ['ida 22T08 23T08', 'jonas 23T08 24T08', 'ida 24T08 25T08'])
  assert.deepEqual(short(shiftsOf(daily, at('21T10'), at('22T10'))), ['jonas 21T08 22T08', 'ida 22T08 23T08'])
  assert.deepEqual(short(shiftsOf({ ...daily, rotation: 'weekly' }, at('23T00'), at('30T00'))), ['ida 22T08 29T08', 'jonas 29T08 05T08'])
  assert.equal(shiftsOf({ ...daily, members: ['ida'] }, at('22T10'), at('28T10')).length, 1)
})

test('a cover takes its part of a turn, or several turns', () => {
  const cover = (from: string, to: string, who = 'eva') => ({ ...daily, overrides: [{ who, from: `2026-12-${from}:00:00Z`, to: `2026-12-${to}:00:00Z`, reason: 'off' }] })
  assert.deepEqual(short(shiftsOf(cover('22T12', '22T18'), at('22T10'), at('23T09'))), ['ida 22T08 22T12', 'eva for ida 22T12 22T18', 'ida 22T18 23T08', 'jonas 23T08 24T08'])
  // It had begun before the time that is asked for.
  assert.deepEqual(short(shiftsOf(cover('22T09', '22T18'), at('22T10'), at('23T07'))), ['eva for ida 22T08 22T18', 'ida 22T18 23T08'])
  // His own neighbour covers for him: two turns, and one can see which is which.
  assert.deepEqual(short(shiftsOf(cover('23T08', '24T08', 'ida'), at('22T10'), at('25T07'))), ['ida 22T08 23T08', 'ida for jonas 23T08 24T08', 'ida 24T08 25T08'])
})

test('an alert takes the first route that matches, and the next ones where it goes on', () => {
  const route = (id: string, rest: Partial<Route>) => ({ id, severities: [], services: [], continue: false, ...rest }) as unknown as Route
  const routes = [route('critical', { severities: ['critical'], continue: true }), route('db', { services: ['orders-db'] }), route('rest', {})]
  const ids = (...a: [Parameters<typeof routesFor>[1], string[]?]) => routesFor(routes, ...a).map((r) => r.id)
  assert.deepEqual(ids('critical', ['search']), ['critical', 'rest'])
  assert.deepEqual(ids('warning', ['orders-db']), ['db'])
  assert.deepEqual(ids('warning', []), ['rest'])
  // Which service it will be about is not known yet.
  assert.deepEqual(ids('warning'), ['db', 'rest'])
})

test('which services an alert is about is known when it watches some, or once it fires', () => {
  const about = (query: object, state?: object) => aboutOf({ query, condition: { type: 'threshold' }, state } as unknown as AlertRule)
  const broke = { breaches: [{ labels: { service: 'mail' } }] }
  assert.deepEqual(about({ source: 'traces', service: ['search'] }), ['search'])
  assert.deepEqual(about({ source: 'profiles', service: 'search' }), ['search'])
  assert.equal(about({ source: 'traces', group_by: 'service' }), undefined)
  assert.deepEqual(about({ source: 'traces', group_by: 'service' }, { ...broke, state: 'firing' }), ['mail'])
  // A disk is about no service, so a route for some services never takes it.
  assert.deepEqual(about({ source: 'metrics', group_by: ['host'] }), [])
})

test('what a route takes is said in words', () => {
  assert.equal(takesOf({ severities: ['critical'], services: [] }), 'Critical, from any service')
  assert.equal(takesOf({ severities: ['warning', 'info'], services: ['a', 'b', 'c'] }), 'Warning or info, from a, b or c')
  assert.equal(takesOf({ severities: [], services: ['orders-db'] }), 'Every alert from orders-db')
  assert.equal(takesOf({ severities: [], services: [] }), 'Every alert')
})
