import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ruleSchema } from './schema.ts'
import { AlertService } from './service.ts'

const MINUTE = 60_000
const NOW = 1_700_000_050_000 // ten seconds into a minute
type Rows = { ago: number; n: number; label?: string }[]

/** An alert service that only knows exceptions: so many, so many minutes before `now`. `heard`: whether anything else arrives from the project, which began `age` minutes ago. */
function service(rows: Rows, now = NOW, heard = true, age = Math.max(0, ...rows.map((r) => r.ago))) {
  const exceptions = {
    series: async (_p: string, q: { step: number; group_by?: string }, w: { from: number; to: number }, zeros: boolean) => {
      assert.equal(zeros, false, 'a rule asks for what there was')
      const split = new Map<string, Map<number, number>>()
      for (const r of rows) {
        const at = now - r.ago * MINUTE
        if (at < w.from || at >= w.to) continue
        const of = split.get(r.label ?? '') ?? new Map<number, number>()
        const t = Math.floor(at / 1000 / q.step) * q.step
        split.set(r.label ?? '', of.set(t, (of.get(t) ?? 0) + r.n))
      }
      return { unit: '{exception}', agg: 'count', interval_seconds: q.step, series: [...split].map(([type, points]) => ({ labels: q.group_by ? { type } : {}, points: [...points].sort((a, b) => a[0] - b[0]) })) }
    },
  }
  const none = {} as never
  const repo = { heard: async (_p: string, at: number, side = '>=') => (side === '<' ? now - age * MINUTE < at : heard) }
  return new AlertService(repo as never, none, none, none, exceptions as never, none, none, none, none, none, none)
}
const rule = (condition: object, query: object = {}) => ruleSchema.parse({ name: 'r', query: { source: 'exceptions', measure: 'count', ...query }, condition })
const threshold = (op: string, value: number, window_minutes = 5, reduce = 'sum') => ({ type: 'threshold', reduce, window_minutes, op, threshold: value })
const said = async (s: AlertService, condition: object, query?: object) => {
  const r = await s.evaluate('p', rule(condition, query), NOW)
  return [r.state, r.value, r.message]
}

test('a count of nothing is 0: not above anything, and below 1', async () => {
  assert.deepEqual(await said(service([]), threshold('above', 5, 1)), ['ok', null, 'exceptions is not above 5 (sum over 1m)'])
  assert.deepEqual(await said(service([]), threshold('below', 1, 1)), ['firing', 0, 'exceptions below 1 (sum over 1m): all 0'])
  // An average is over every minute of the window, not over those with something in them.
  assert.deepEqual((await said(service([{ ago: 2, n: 10 }]), threshold('above', 5, 5, 'avg'))).slice(0, 1), ['ok'])
  assert.deepEqual((await said(service([{ ago: 2, n: 10 }]), threshold('above', 1, 5, 'avg'))).slice(0, 2), ['firing', 2])
})

test('a project gone silent altogether: no all-clear, but what should come and does not is still told', async () => {
  assert.deepEqual(await said(service([], NOW, false), threshold('above', 5)), ['nodata', null, 'No data for exceptions in the last 5m, nor anything else from the project'])
  assert.equal((await said(service([], NOW, false), threshold('below', 1)))[0], 'firing')
})

test('what may still be on its way is not missing yet', async () => {
  // Eight a minute until ten seconds ago: the minute that ended then has none so far, and is not judged.
  const steady = Array.from({ length: 8 }, (_, i) => ({ ago: i + 1.5, n: 8 }))
  assert.equal((await said(service(steady), threshold('below', 5, 5, 'last')))[0], 'ok')
  assert.equal((await said(service(steady), threshold('below', 5, 5, 'min')))[0], 'ok')
  // Half a minute later it is.
  assert.equal((await service(steady).evaluate('p', rule(threshold('below', 5, 5, 'last')), NOW + 25_000)).value, 0)
})

test('split into groups, one gone quiet is not judged on its silence', async () => {
  const rows = [{ ago: 3, n: 4, label: 'TimeoutError' }]
  assert.equal((await said(service(rows), threshold('below', 1, 5, 'last'), { group_by: 'type' }))[0], 'ok')
  assert.equal((await said(service([]), threshold('below', 1), { group_by: 'type' }))[0], 'nodata')
})

test('unusual: a stop is, a beginning is not', async () => {
  const day = (from: number, to: number) => Array.from({ length: from - to }, (_, i) => ({ ago: to + i + 0.5, n: 9 + (i % 3) }))
  const anomaly = (direction: string) => ({ type: 'anomaly', reduce: 'avg', window_minutes: 5, direction, sensitivity: 3, baseline_hours: 24 })
  const r = await service(day(1400, 7)).evaluate('p', rule(anomaly('below')), NOW)
  assert.deepEqual([r.state, r.value, Math.round(r.breaches[0]!.expected!)], ['firing', 0, 10])
  assert.equal((await said(service(day(8, 0)), anomaly('above')))[0], 'ok', 'a project eight minutes old')
  assert.equal((await said(service([]), anomaly('both')))[0], 'ok', 'one that never had any')
  // The first errors in more than a day: nothing is as unusual. One alone is not.
  const burst = (n: number) => service(Array.from({ length: 4 }, (_, i) => ({ ago: i + 1, n })), NOW, true, 10_000)
  assert.equal((await said(burst(9), { ...anomaly('above'), reduce: 'sum' }))[0], 'firing')
  assert.equal((await said(burst(1), { ...anomaly('above'), reduce: 'sum' }))[0], 'ok')
})

test('on past data it is judged the same way', async () => {
  const now = Date.now()
  // One a minute for a day, but for the hour from ten to nine hours ago.
  const rows = Array.from({ length: 1500 }, (_, i) => ({ ago: i + 0.5, n: 1 })).filter((r) => r.ago < 540 || r.ago > 600)
  const r = await service(rows, now).backtest('p', rule(threshold('below', 1, 10)), 1)
  assert.equal(r.firings, 1)
  assert.ok(Math.abs(r.firing_share * 1440 - 50) < 3, `${r.firing_share * 1440} minutes`)
  // The days before a project began were no silence. One that never had any would have fired all along.
  assert.equal((await service(rows.slice(0, 120), now).backtest('p', rule(threshold('below', 1, 10)), 1)).firings, 0)
  assert.ok((await service([], now).backtest('p', rule(threshold('below', 1, 10)), 1)).firing_share > 0.99) // the last minute may still be on its way
  assert.equal((await service([], now).backtest('p', rule(threshold('above', 1, 10)), 1)).firings, 0)
})

test('a share over the last minute is judged on the last whole one', async () => {
  // Requests are kept by the minute, and the one a window begins in is not read.
  const traces = {
    series: async (_p: string, _q: unknown, w: { from: number; to: number }) => {
      const minutes = []
      for (let t = Math.ceil(w.from / MINUTE) * 60; t * 1000 < w.to; t += 60) minutes.push([t, 0.4])
      return { unit: '1', agg: 'error_rate', interval_seconds: 60, series: [{ labels: {}, points: minutes }] }
    },
  }
  const none = {} as never
  const s = new AlertService({ heard: async () => true } as never, none, traces as never, none, none, none, none, none, none, none, none)
  const r = await s.evaluate('p', rule(threshold('above', 0.05, 1, 'avg'), { source: 'traces', measure: 'error_rate' }), NOW)
  assert.deepEqual([r.state, r.value], ['firing', 0.4])
})
