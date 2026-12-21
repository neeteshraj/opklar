import assert from 'node:assert/strict'
import { test } from 'node:test'
import { preferencesBody } from './schema.ts'

test('preferences: real zones and console paths only; null clears; unknown fields refused', () => {
  const ok = (v: unknown) => preferencesBody.safeParse(v).success
  assert.ok(ok({ theme: 'dark', timezone: 'Asia/Kathmandu', clock: '12h', range: '6h', home: '/dashboards/a1-b2', wrap_logs: true, density: 'compact' }))
  assert.ok(ok({ timezone: null, home: null }))
  assert.ok(ok({}))
  assert.ok(!ok({ timezone: 'Mars/Olympus' }))
  assert.ok(!ok({ home: 'https://evil.example' }))
  assert.ok(!ok({ home: '/logs?x=<script>' }))
  assert.ok(ok({ range: '90d' }) && ok({ range: '1y' }))
  assert.ok(!ok({ range: '2y' }))
  assert.ok(!ok({ font: 'Comic Sans' }))
  assert.ok(ok({ watch: ['services', 'product'], coming_from: 'grafana', onboarded: true, checklist_hidden: false }))
  assert.ok(!ok({ watch: ['everything'] }))
})
