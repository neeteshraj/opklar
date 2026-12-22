import assert from 'node:assert/strict'
import { test } from 'node:test'
import { componentStatus, inMaintenance, overallOf, sortNotices } from './notices.ts'
import type { Notice } from './schema.ts'

const NOW = Date.parse('2026-12-21T12:00:00Z')
const H = 3_600_000
const at = (ms: number) => new Date(ms).toISOString()
const incident = (id: string, impact: 'minor' | 'major', statuses: string[], components = ['api'], ago = H): Notice => ({
  id, page_id: 'p', kind: 'incident', title: id, impact, components, created_at: at(NOW - ago),
  updates: statuses.map((status, i) => ({ at: at(NOW - ago + i * 600_000), status: status as never, message: status })),
})
const maintenance = (id: string, from: number, to: number, components = ['db']): Notice => ({
  id, page_id: 'p', kind: 'maintenance', title: id, components, created_at: at(NOW - 2 * H), starts_at: at(NOW + from), ends_at: at(NOW + to), updates: [{ at: at(NOW - 2 * H), message: 'planned' }],
})

test('active, upcoming and past', () => {
  const open = incident('open', 'minor', ['investigating', 'identified'])
  const done = incident('done', 'major', ['investigating', 'resolved'])
  const old = incident('old', 'major', ['investigating', 'resolved'], ['api'], 40 * 24 * H)
  const now = maintenance('now', -H, H)
  const soon = maintenance('soon', 24 * H, 26 * H)
  const later = maintenance('later', 30 * 24 * H, 30 * 24 * H + H)
  const finished = maintenance('finished', -5 * H, -4 * H)
  const s = sortNotices([open, done, old, now, soon, later, finished], NOW)
  assert.deepEqual(s.incidents.map((n) => n.id), ['open'])
  assert.deepEqual(s.maintenance.map((n) => n.id), ['now', 'soon'])
  assert.deepEqual(s.past.map((n) => n.id).sort(), ['done', 'finished'])
})

test('component states and the banner', () => {
  const minor = incident('m', 'minor', ['investigating'], ['api'])
  const work = maintenance('w', -H, H, ['db'])
  assert.equal(componentStatus('up', 'api', [minor, work], NOW), 'degraded')
  assert.equal(componentStatus('up', 'db', [minor, work], NOW), 'maintenance')
  assert.equal(componentStatus('down', 'db', [work], NOW), 'maintenance', 'failures inside planned maintenance read as maintenance')
  assert.equal(componentStatus('down', 'api', [work], NOW), 'down', 'outside it, down is down')
  assert.equal(componentStatus('up', 'web', [minor, work], NOW), 'up')
  assert.equal(overallOf(['up', 'up'], [], NOW), 'operational')
  assert.equal(overallOf(['degraded', 'up'], [minor], NOW), 'degraded')
  assert.equal(overallOf(['up', 'maintenance'], [work], NOW), 'maintenance')
  assert.equal(overallOf(['down', 'up'], [], NOW), 'partial')
  assert.equal(overallOf(['up', 'up'], [incident('x', 'major', ['identified'])], NOW), 'major', 'a declared major incident')
  assert.equal(overallOf(['up'], [incident('x', 'major', ['investigating', 'resolved'])], NOW), 'operational', 'resolved no longer counts')
})

test('maintenance holds alerts only inside its window and for its checks', () => {
  const work = maintenance('w', -H, H, ['db'])
  assert.ok(inMaintenance([work], 'db', NOW))
  assert.ok(!inMaintenance([work], 'api', NOW))
  assert.ok(!inMaintenance([work], 'db', NOW + 2 * H))
})

test('weekly maintenance holds checks each week, and lists as its next occurrence', () => {
  const first = Date.parse('2026-12-22T02:00:00Z')
  const weekly = { id: 'm', page_id: 'p', kind: 'maintenance' as const, title: 'Patch night', components: ['c1'], starts_at: new Date(first).toISOString(), ends_at: new Date(first + 2 * 3600_000).toISOString(), repeat: 'weekly' as const, until: null, created_at: '', updates: [] }
  const week = 7 * 86_400_000
  assert.equal(inMaintenance([weekly], 'c1', first + week + 3600_000), true)
  assert.equal(inMaintenance([weekly], 'c1', first + week + 3 * 3600_000), false)
  const upcoming = sortNotices([weekly], first + 3 * 3600_000).maintenance
  assert.equal(upcoming[0]?.starts_at, new Date(first + week).toISOString())
})
