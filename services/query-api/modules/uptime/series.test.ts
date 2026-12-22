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
  assert.deepEqual([asked.length, none.series, none.unit], [2, [], '1'])
})
