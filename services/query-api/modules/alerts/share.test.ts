import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ruleSchema } from './schema.ts'
import { AlertService } from './service.ts'

const MINUTE = 60_000
const now = 1_800_000_000_400 // not on a whole second, as a clock is
const start = (windows: number) => Math.floor((now - windows * 60 * MINUTE) / 1000)

/** An alert service that only knows replays, and what it asked of them. */
function service(series: { labels: Record<string, string>; points: [number, number][] }[]) {
  const asked: unknown[][] = []
  const replays = {
    series: async (...a: unknown[]) => {
      asked.push(a.slice(2))
      return { unit: '1', agg: 'share', interval_seconds: 3600, series }
    },
    latest: async () => new Map([['1.5', { session_id: 's_1', at: 'then' }]]),
  }
  const none = {} as never
  return { asked, alerts: new AlertService(none, none, none, none, none, none, none, none, none, none, replays as never) }
}
const rule = (condition: object, query: object = {}) => ruleSchema.parse({ name: 'r', query: { source: 'replays', measure: 'error_free', service: ['shop'], group_by: 'release', min_visits: 20, ...query }, condition })
const below = { type: 'threshold', reduce: 'avg', window_minutes: 60, op: 'below', threshold: 0.99 }

test('a share is judged over the window as one, says how low, and which replay to watch', async () => {
  const { alerts, asked } = service([
    { labels: { release: '1.5' }, points: [[start(1), 0.9712]] },
    { labels: { release: '1.4' }, points: [[start(1), 0.9987]] },
  ])
  const r = await alerts.evaluate('p', rule(below), now)
  assert.deepEqual(asked, [[{ from: now - 60 * MINUTE, to: now }, 3600, true]])
  assert.equal(r.state, 'firing')
  assert.equal(r.message, 'share of visits of shop without an error in the page below 99% (over 60m): 1.5 97.12%')
  assert.deepEqual(r.breaches, [{ labels: { release: '1.5' }, value: 0.9712, replay: { session_id: 's_1', at: 'then' } }])
})

test('an unusual share: this window against the ones before it, not mixed with the last of them', async () => {
  const before = Array.from({ length: 23 }, (_, i): [number, number] => [start(24 - i), i % 2 ? 0.99 : 0.98])
  const anomaly = { type: 'anomaly', reduce: 'avg', window_minutes: 60, direction: 'below', sensitivity: 3, baseline_hours: 24 }
  assert.equal((await service([{ labels: {}, points: [...before, [start(1), 0.985]] }]).alerts.evaluate('p', rule(anomaly), now)).state, 'ok')
  const r = await service([{ labels: {}, points: [...before, [start(1), 0.9]] }]).alerts.evaluate('p', rule(anomaly), now)
  assert.deepEqual([r.state, r.breaches[0]!.value], ['firing', 0.9])
})

test('too few visits: no verdict, and why', async () => {
  const r = await service([]).alerts.evaluate('p', rule(below), now)
  assert.deepEqual([r.state, r.message], ['nodata', 'Under 20 in the last 60m, too few for the share of visits of shop without an error in the page'])
})

test('on past data it is judged by its window too, not by the minute', async () => {
  const { alerts, asked } = service([{ labels: {}, points: [] }])
  await alerts.backtest('p', rule(below), 7)
  assert.equal(asked[0]![1], 3600)
})
