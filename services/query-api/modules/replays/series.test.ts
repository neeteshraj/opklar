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
  assert.deepEqual(r.series.map((x) => [x.labels.kind, ...x.points.slice(0, 4)]), [['Rage clicks', [0, 0], [60, 2], [120, 3], [180, 0]], ['Dead clicks', [0, 0], [60, 1], [120, 0], [180, 0]]])
  const watch = new ReplayService({ latest: async () => [{ label: 'rage', session_id: 's_1', at: 'then' }] } as never, {} as never)
  assert.deepEqual([...(await watch.latest('p', replaysQuerySchema.parse({ source: 'replays', group_by: 'kind' }), w))], [['Rage clicks', { session_id: 's_1', at: 'then' }]])
  assert.equal((await s.series('p', replaysQuerySchema.parse({ source: 'replays', measure: 'sessions' }), w)).unit, '{session}')
})

test('replay shares: a share of visits or people, by release, in steps counted back from the end of a rule\'s window', async () => {
  const asked: number[][] = []
  const repo = {
    shares: async (_p: string, _q: unknown, _w: unknown, step: number, origin: number) => {
      asked.push([step, origin])
      return [{ bucket: 60, label: '1.4', n: 30, share: 1 }, { bucket: 60, label: '', n: 40, share: 0.9 }]
    },
  }
  const s = new ReplayService(repo as never, {} as never)
  const q = replaysQuerySchema.parse({ source: 'replays', measure: 'error_free', group_by: 'release', min_visits: 20 })
  const r = await s.series('p', q, { from: 0, to: 3600_000 }, 1500, true)
  assert.deepEqual([r.unit, r.agg], ['1', 'share'])
  assert.deepEqual(r.series, [{ labels: { release: 'no release named' }, points: [[60, 0.9]] }, { labels: { release: '1.4' }, points: [[60, 1]] }])
  // An hour in steps of 25 minutes begins 15 minutes before it; a chart keeps to the clock.
  await s.series('p', q, { from: 0, to: 3600_000 }, 300)
  assert.deepEqual(asked, [[1500, -900_000], [300, 0]])
  // Nothing about a click says which visits a share is of.
  for (const wrong of [{ page: '/cart' }, { kind: 'rage' }, { group_by: 'element' }]) assert.equal(replaysQuerySchema.safeParse({ source: 'replays', measure: 'error_free_people', ...wrong }).success, false)
})

test('releases: the share of visits and people without a page error, against the one before of the same app', async () => {
  const row = (service: string, release: string, sessions: number, failed_sessions: number) => ({ service, release, sessions, failed_sessions, people: 10, hit_people: 1, errors: failed_sessions, first_seen: '', last_seen: '' })
  const rows = [row('shop', '3', 100, 10), row('admin', '9', 50, 0), row('shop', '2', 200, 4), row('shop', '1', 5, 5)]
  const r = await new ReplayService({ releases: async () => rows } as never, {} as never).releases('p', { from: 0, to: 1 })
  assert.deepEqual(r.map((x) => [x.release, +x.free_sessions.toFixed(3), x.free_people, x.change === null ? null : +x.change.toFixed(3)]), [['3', 0.9, 0.9, -0.08], ['9', 1, 0.9, null], ['2', 0.98, 0.9, null], ['1', 0, 0.9, null]])
})
