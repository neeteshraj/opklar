import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dueAt, render, stats } from './report.ts'

const base = {
  project: 'Shop <prod>',
  projectId: 'p1',
  console: 'https://opklar.example',
  from: Date.parse('2026-12-14T09:00:00Z'),
  to: Date.parse('2026-12-21T09:00:00Z'),
  worse_deploys: [{ service: 'checkout', version: '2.0.0', at: '2026-12-15T10:00:00Z' }],
  open_actions: [{ text: 'Add a lock test', owner: 'inventory', incident: 'Orders are failing, 2026-12-15' }],
}
const inc = (name: string, severity: string, start: string, minutes: number | null, ackSeconds: number | null) => ({
  name,
  severity,
  started: `2026-12-${start}:00Z`,
  ended: minutes === null ? null : new Date(Date.parse(`2026-12-${start}:00Z`) + minutes * 60_000).toISOString(),
  to_ack: ackSeconds === null ? null : ackSeconds * 1000,
})

test('stats: medians, the longest, the noisiest rules, unacknowledged and still firing', () => {
  const s = stats({ ...base, incidents: [inc('Orders', 'critical', '15T10:00', 10, 30), inc('Orders', 'critical', '16T10:00', 30, 90), inc('Disk', 'warning', '17T10:00', 20, null), inc('Lag', 'warning', '18T10:00', null, 60)] })
  assert.deepEqual([s.incidents, s.firing, s.unacknowledged, s.median_ack, s.median_resolve, s.longest], [4, 1, 1, 60_000, 1_200_000, 1_800_000])
  assert.deepEqual(s.by_severity, { critical: 2, warning: 2 })
  assert.deepEqual(s.noisiest, [['Orders', 2], ['Disk', 1], ['Lag', 1]])
})

test('render: subject, text and escaped HTML, with links into the console', () => {
  const r = render({ ...base, incidents: [inc('Orders <failing>', 'critical', '15T10:00', 10, 30)] })
  assert.equal(r.subject, 'Shop <prod>: 1 incident this week, 1 action item open')
  assert.match(r.text, /Incidents: 1 \(1 critical\)\nTime to acknowledge: median 30s\nTime to resolve: median 10m, longest 10m/)
  assert.match(r.text, /- Add a lock test \(inventory\), from Orders are failing, 2026-12-15/)
  assert.match(r.text, /https:\/\/opklar\.example\/console\/incidents\?view=actions&project=p1/)
  assert.match(r.html, /<h1[^>]*>Shop &#60;prod&#62;: 1 incident this week/)
  assert.match(r.html, /Orders &#60;failing&#62; \(1\)/)
  assert.doesNotMatch(r.html, /<failing>|<prod>/)
  assert.match(render({ ...base, incidents: [inc('Lag', 'warning', '18T10:00', null, null)] }).text, /Time to resolve: none resolved yet/)
  const quiet = render({ ...base, incidents: [], worse_deploys: [], open_actions: [] })
  assert.equal(quiet.subject, 'Shop <prod>: no incidents this week')
  assert.match(quiet.text, /Incidents: none\nDeploys that made things worse: none\n\nOpen action items: none/)
})

test('dueAt: the latest weekday and hour (UTC) at or before now', () => {
  // Tuesday 2026-12-22 10:30 UTC; reports on Mondays at 09:00.
  const now = Date.parse('2026-12-22T10:30:00Z')
  assert.equal(new Date(dueAt(now, 1, 9)).toISOString(), '2026-12-21T09:00:00.000Z')
  // Tuesday at 11:00 has not come yet: last week's.
  assert.equal(new Date(dueAt(now, 2, 11)).toISOString(), '2026-12-15T11:00:00.000Z')
  assert.equal(new Date(dueAt(now, 2, 10)).toISOString(), '2026-12-22T10:00:00.000Z')
})
