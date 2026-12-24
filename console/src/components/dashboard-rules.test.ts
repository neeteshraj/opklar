import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DashboardPanel, PanelQuery } from '../lib/api.ts'
import { happens, nameOf, narrow, placed, rowsOf, snap, variableName } from './dashboard-rules.ts'

test('panels fill rows of twelve columns, and a dragged edge finds the nearest width', () => {
  const rows = rowsOf([3, 3, 3, 3, 8, 4, 8, 6, 12].map((width) => ({ width }) as DashboardPanel))
  assert.deepEqual(rows.map((r) => r.map((p) => p.width)), [[3, 3, 3, 3], [8, 4], [8], [6], [12]])
  assert.deepEqual([1, 3.4, 5.2, 7.1, 9.9, 10.1, 14].map(snap), [3, 3, 6, 8, 8, 12, 12])
})

test('a panel without a name is called after what it shows', () => {
  const called = (query: PanelQuery, title = '') => nameOf({ title, query })
  assert.equal(called({ source: 'traces', measure: 'errors' }, ' Trouble '), 'Trouble')
  assert.equal(called({ source: 'metrics', metric: 'shop.payments' }), 'shop.payments')
  assert.equal(called({ source: 'traces', measure: 'p95' }), 'p95 latency')
  assert.match(called({ source: 'logs', measure: 'count' }), /^[A-Z]/)
})

test('what is counted as it happens, and what is measured', () => {
  assert.equal(happens({ source: 'logs', measure: 'count' }), true)
  assert.equal(happens({ source: 'traces', measure: 'rate' }), true)
  assert.equal(happens({ source: 'traces', measure: 'p95' }), false)
  assert.equal(happens({ source: 'replays', measure: 'error_free' }), false)
  assert.equal(happens({ source: 'metrics', metric: 'shop.payments', agg: 'rate' }), false)
})

test('a panel is put before or after another one', () => {
  const panels = ['a', 'b', 'c'].map((id) => ({ id }) as DashboardPanel)
  const order = (id: string, target: string, after: boolean) => placed(panels, id, target, after).map((p) => p.id).join('')
  assert.equal(order('a', 'c', true), 'bca')
  assert.equal(order('c', 'a', false), 'cab')
  assert.equal(order('b', 'b', true), 'abc')
})

test('the filters of a dashboard narrow what they can, and leave the rest as it is', () => {
  const env = [{ key: 'deployment.environment.name', value: 'prod' }]
  assert.deepEqual(narrow({ source: 'metrics', metric: 'm', where: ['service:web', 'host:a'] }, 'shop', env), { source: 'metrics', metric: 'm', where: ['host:a', 'service:shop', 'deployment.environment.name:prod'] })
  assert.deepEqual(narrow({ source: 'logs', measure: 'count' }, undefined, [{ key: 'service.name', value: 'mail' }]), { source: 'logs', measure: 'count', service: ['mail'] })
  const vitals: PanelQuery = { source: 'vitals', metric: 'LCP' }
  const errors: PanelQuery = { source: 'exceptions', measure: 'count' }
  assert.equal(narrow(vitals, 'shop', env), vitals)
  assert.equal(narrow(errors, undefined, env), errors)
})

test('a variable is named after its label', () => {
  assert.equal(variableName('Environment', []), 'environment')
  assert.equal(variableName('Environment', ['environment', 'environment_2']), 'environment_3')
  assert.equal(variableName('2nd region!', []), 'v_2nd_region')
  assert.equal(variableName('Ø', []), 'var')
})
