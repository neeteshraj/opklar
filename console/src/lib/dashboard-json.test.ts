import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseDashboard, toJson } from './dashboard-json.ts'

test('dashboard JSON: exported without ids, read back with fresh ones, and what is wrong is said', () => {
  const panel = { id: 'abc', title: 'Requests', view: 'line' as const, width: 6 as const, query: { source: 'traces' as const, measure: 'rate' as const } }
  const text = toJson({ title: 'Shop', description: 'd', panels: [panel] })
  assert.equal(JSON.parse(text).panels[0].id, undefined)
  const parsed = parseDashboard(text)
  assert.ok('body' in parsed)
  assert.equal(parsed.body.title, 'Shop')
  assert.equal(parsed.body.panels[0]!.title, 'Requests')
  assert.match(parsed.body.panels[0]!.id, /^[0-9a-f]{8}$/)
  assert.notEqual(parsed.body.panels[0]!.id, 'abc')
  assert.match((parseDashboard('{"title": "x",') as { error: string }).error, /^Not valid JSON/)
  assert.match((parseDashboard('[]') as { error: string }).error, /object/)
  assert.match((parseDashboard('{"title": " ", "panels": []}') as { error: string }).error, /^title/)
  assert.match((parseDashboard('{"title": "x", "panels": {}}') as { error: string }).error, /^panels/)
  assert.deepEqual(parseDashboard('{"title": "x", "panels": []}'), { body: { title: 'x', description: '', panels: [], variables: [] } })
  // Variables travel with the dashboard.
  const env = { name: 'env', label: 'Environment', key: 'deployment.environment.name' }
  const back = parseDashboard(toJson({ title: 'v', description: '', panels: [], variables: [env] })) as { body: { variables: unknown[] } }
  assert.deepEqual(back.body.variables, [env])
})
