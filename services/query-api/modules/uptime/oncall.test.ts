import assert from 'node:assert/strict'
import { test } from 'node:test'
import { uptimeRoutes } from './service.ts'
import { checkSchema, type Check } from './schema.ts'
import type { Route } from '../alerts/oncall.ts'

const route = (name: string, over: Partial<Route> = {}): Route => ({ id: name, name, position: 0, severities: [], services: [], schedule_id: null, channels: [], escalate_after_minutes: null, continue: false, ...over })
const check = (over: object): Check => ({ ...checkSchema.parse({ name: 'api', url: 'https://example.com', ...over }), id: 'c1', project: 'p' })

test("an uptime check takes the on-call routes that match its severity, and its tags as services", () => {
  const routes = [
    route('payments', { position: 0, services: ['payments'] }),
    route('critical', { position: 1, severities: ['critical'] }),
    route('rest', { position: 2 }),
  ]
  const names = (c: Check) => uptimeRoutes(routes, c).map((r) => r.name)
  assert.deepEqual(names(check({ tags: ['payments'], severity: 'critical' })), ['payments'])
  assert.deepEqual(names(check({ severity: 'critical' })), ['critical'])
  assert.deepEqual(names(check({ severity: 'warning' })), ['rest'])
  // A route that continues lets the next match too.
  assert.deepEqual(uptimeRoutes([route('all', { continue: true }), route('critical', { position: 1, severities: ['critical'] })], check({ severity: 'critical' })).map((r) => r.name), ['all', 'critical'])
})
