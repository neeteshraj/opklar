import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replaysQuerySchema } from '../dashboards/schema.ts'
import { ReplayService } from './service.ts'

test('replay series: kinds in words, the busiest first, in the shape every source answers with', async () => {
  const repo = {
    series: async () => [
      { bucket: 60, label: 'dead', n: 1 },
      { bucket: 60, label: 'rage', n: 2 },
      { bucket: 120, label: 'rage', n: 3 },
    ],
  }
  const s = new ReplayService(repo as never, {} as never)
  const w = { from: 0, to: 3600_000 }
  const r = await s.series('p', replaysQuerySchema.parse({ source: 'replays', group_by: 'kind' }), w)
  assert.deepEqual([r.unit, r.agg, r.interval_seconds], ['{click}', 'count', 60])
  assert.deepEqual(r.series, [{ labels: { kind: 'Rage clicks' }, points: [[60, 2], [120, 3]] }, { labels: { kind: 'Dead clicks' }, points: [[60, 1]] }])
  const watch = new ReplayService({ latest: async () => [{ label: 'rage', session_id: 's_1', at: 'then' }] } as never, {} as never)
  assert.deepEqual([...(await watch.latest('p', replaysQuerySchema.parse({ source: 'replays', group_by: 'kind' }), w))], [['Rage clicks', { session_id: 's_1', at: 'then' }]])
  assert.equal((await s.series('p', replaysQuerySchema.parse({ source: 'replays', measure: 'sessions' }), w)).unit, '{session}')
})
