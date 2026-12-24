import assert from 'node:assert/strict'
import { test } from 'node:test'
import { UptimeService } from './service.ts'
import { uptimeQuerySchema } from '../dashboards/schema.ts'

function service() {
  const asked: (string[] | null)[] = []
  const repo = {
    list: async () => [
      { id: 'a', name: 'Checkout API', tags: ['payments'] },
      { id: 'b', name: 'Search', tags: [] },
    ],
    series: async (_p: string, ids: string[] | null) => {
      asked.push(ids)
      return [
        { bucket: 60, label: 'a', v: 120.4567, n: 2 },
        { bucket: 60, label: 'gone', v: 80, n: 1 },
        { bucket: 120, label: 'a', v: null, n: 0 },
      ]
    },
  }
  return { asked, s: new UptimeService(repo as never, {} as never, {} as never, {} as never, null, {} as never) }
}
const w = { from: 0, to: 3600_000 }

test('uptime series: checks by tag or id, labelled by name; nothing asked when a tag matches no check', async () => {
  const { s, asked } = service()
  const r = await s.series('p', uptimeQuerySchema.parse({ source: 'uptime', measure: 'duration_ms', tag: 'payments', group_by: 'check' }), w, 60)
  assert.deepEqual(asked[0], ['a'])
  assert.deepEqual(r.series.map((x) => [x.labels.check, x.points]), [['Checkout API', [[60, 120.457], [120, null]]], ['a deleted check', [[60, 80]]]])
  assert.equal(r.unit, 'ms')
  await s.series('p', uptimeQuerySchema.parse({ source: 'uptime', measure: 'failed_share' }), w, 60)
  assert.equal(asked[1], null, 'every check')
  const none = await s.series('p', uptimeQuerySchema.parse({ source: 'uptime', measure: 'cls', tag: 'nobody' }), w, 60)
  assert.deepEqual([asked.length, none.series, none.unit], [2, [], ''])
})

test('uptime by place: named as people named it, and one that was removed by its id', async () => {
  const repo = {
    list: async () => [],
    series: async () => ['server', 'sao-paulo', 'gone'].map((label, i) => ({ bucket: 60, label, v: 10, n: 9 - i })),
    locations: async () => [{ id: 'sao-paulo', name: 'S\u00e3o Paulo' }],
  }
  const s = new UptimeService(repo as never, {} as never, {} as never, {} as never, null, {} as never)
  const r = await s.series('p', uptimeQuerySchema.parse({ source: 'uptime', measure: 'duration_ms', group_by: 'location' }), w, 60)
  assert.deepEqual(r.series.map((x) => x.labels.location), ['This server', 'S\u00e3o Paulo', 'gone'])
})

test('a place is removed from the checks that use it, but not from under one that has no other', async () => {
  const saved: [string, string[]][] = []
  const removed: string[] = []
  let checks = [{ id: 'a', project: 'p', name: 'Shop', locations: ['eu', 'us'] }, { id: 'b', project: 'p', name: 'Search', locations: ['us'] }]
  const repo = {
    locations: async () => [{ id: 'eu', name: 'Frankfurt' }, { id: 'us', name: 'Ohio' }],
    list: async () => checks,
    save: async (_p: string, id: string, spec: { locations: string[] }) => saved.push([id, spec.locations]),
    removeLocation: async (_p: string, id: string) => removed.push(id),
  }
  const s = new UptimeService(repo as never, {} as never, {} as never, {} as never, null, {} as never)
  await assert.rejects(s.removeLocation('p', 'us'), /Search is checked from there only\. Choose another place for it first/)
  assert.deepEqual([saved, removed], [[], []], 'nothing half done')
  await s.removeLocation('p', 'eu')
  assert.deepEqual([saved, removed], [[['a', ['us']]], ['eu']])
  checks = []
  await assert.rejects(s.removeLocation('p', 'mars'), /no such probe location/)
})
