import assert from 'node:assert/strict'
import { test } from 'node:test'
import { routeSchema, scheduleSchema } from '../alerts/oncall.ts'
import { ruleSchema } from '../alerts/schema.ts'
import { dashboardSchema } from '../dashboards/schema.ts'
import { sloSchema } from '../slos/schema.ts'
import { pageSchema } from '../status/schema.ts'
import { checkSchema } from '../uptime/schema.ts'

// A setup import leaves a part alone when the file has it as the project does: both go through the same schema,
// and the project's has been through it once already. So each schema must give the same thing twice.
const cases: [string, { parse: (v: unknown) => unknown }, unknown][] = [
  ['check', checkSchema, { name: 'API', url: 'https://example.com', tags: ['web'] }],
  ['heartbeat', checkSchema, { name: 'Backup', url: 'heartbeat://backup', interval_seconds: 86_400, locations: ['server', 'x'] }],
  ['dns', checkSchema, { name: 'MX', url: 'dns://example.com', dns: { type: 'MX' } }],
  ['rule', ruleSchema, { name: 'Errors', query: { source: 'traces', measure: 'error_rate' }, condition: { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 0.05 } }],
  ['schedule', scheduleSchema, { name: 'Primary', members: ['a@example.com'], rotation: 'weekly', start: '2026-12-21' }],
  ['route', routeSchema, { name: 'critical', schedule_id: '@0', severities: ['critical'] }],
  ['slo', sloSchema, { name: 'Up', kind: 'uptime', check_id: '@1', objective: 0.999, window_days: 30 }],
  ['page', pageSchema, { title: 'Acme', slug: 'acme', components: [{ check_id: '@1', name: 'API' }] }],
  ['dashboard', dashboardSchema, { title: 'D', panels: [{ id: 'p1', title: 'T', view: 'line', width: 12, query: { source: 'uptime', measure: 'duration_ms' } }] }],
  ['replays rule', ruleSchema, { name: 'Rage', query: { source: 'replays', kind: 'rage', page: '/cart' }, condition: { type: 'threshold', reduce: 'sum', window_minutes: 15, op: 'above', threshold: 5 } }],
  ['share rule', ruleSchema, { name: 'Free', query: { source: 'replays', measure: 'error_free', group_by: 'release', min_visits: 20 }, condition: { type: 'threshold', reduce: 'avg', window_minutes: 60, op: 'below', threshold: 0.99 } }],
]

test('every setup schema gives the same thing when given its own output', () => {
  for (const [what, schema, input] of cases) {
    const once = schema.parse(input)
    assert.equal(JSON.stringify(schema.parse(JSON.parse(JSON.stringify(once)))), JSON.stringify(once), what)
  }
})
