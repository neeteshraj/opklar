import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chartOf, mattersOf, wordsOf } from './attention.ts'

const now = Date.parse('2026-12-23T14:30:00Z')
const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
const nothing = { rules: [], checks: [], slos: [], deployments: [], groups: [] }
const rule = (o: object) => ({ id: 'r1', name: 'Search is slow', description: '', enabled: true, channels: [], silenced_until: null, query: { source: 'traces', measure: 'p95', service: ['search'] }, condition: { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 1500 }, state: { state: 'firing', value: 2410, breaches: [], message: '', since: at(26), evaluated_at: at(0) }, ...o }) as never
const deployment = (o: object) => ({ service: 'search', version: '3.2.0', at: at(28), before: { calls: 100, errors: 0, p95_ms: 96 }, after: { calls: 100, errors: 0, p95_ms: 2400 }, verdict: { verdict: 'worse', errors: 'same', latency: 'worse' }, ...o })
const group = (o: object) => ({ fingerprint: 'f', type: 'BankTimeout', message: '', culprit: '', services: ['payment'], events: 14, users: 14, first_seen: at(300), last_seen: at(2), status: 'unresolved', origin_share: 1, trend: [], ...o }) as never
const slo = (o: object) => ({ id: 's1', name: 'Searches answered', service: 'search', kind: 'latency', threshold_ms: 500, objective: 0.95, window_days: 30, remaining: 0.09, burn_1h: 3, status: 'at risk', ...o }) as never

// A number and its unit are held together by a space that does not break.
const plain = (s: string) => s.replaceAll('\u00a0', ' ')

test('one service is one matter: its alert takes in the deployment, the budget and the exceptions', () => {
  const found = mattersOf({ ...nothing, rules: [rule({})], deployments: [deployment({})], slos: [slo({})], groups: [group({ services: ['search'], fingerprint: 'x' }), group({})] }, now)
  assert.deepEqual(found.map((m) => [m.service, m.tone, !!m.alert, !!m.deployment, !!m.slo, !!m.error]), [['search', 'red', true, true, true, true], ['payment', 'amber', false, false, false, true]])
  assert.equal(plain(wordsOf(found[0]!).sentence), 'search got slow with 3.2.0: 2.41 s, was 96 ms')
  assert.equal(plain(wordsOf(found[0]!).brief), '2.41 s, was 96 ms')
  assert.equal(plain(wordsOf(mattersOf({ ...nothing, rules: [rule({})] }, now)[0]!).brief), '2.41 s, above 1.5 s')
  const { limit, example } = chartOf(found[0]!)
  assert.deepEqual([limit!.value, plain(limit!.label), example], [1500, 'alert above 1.5 s', { service: ['search'], operation: undefined, where: undefined, min_ms: 1500 }])
})

test('quiet: rules that are off or fine, an old exception, and a deployment the next one put right', () => {
  const fine = { state: 'ok', value: 90, breaches: [], message: '', since: at(500), evaluated_at: at(0) }
  assert.deepEqual(mattersOf({ ...nothing, rules: [rule({ enabled: false }), rule({ state: fine })], groups: [group({ first_seen: at(60 * 30) })], deployments: [deployment({}), deployment({ version: '3.2.1', at: at(5), verdict: { verdict: 'better', errors: 'same', latency: 'better' } })] }, now), [])
})

test('a deployment just before it began is shown, one long before is not', () => {
  const calm = { verdict: { verdict: 'watching', errors: 'watching', latency: 'watching' } }
  assert.equal(mattersOf({ ...nothing, rules: [rule({})], deployments: [deployment(calm)] }, now)[0]!.deployment?.version, '3.2.0')
  assert.equal(mattersOf({ ...nothing, rules: [rule({})], deployments: [deployment({ ...calm, at: at(200) })] }, now)[0]!.deployment, undefined)
})

test('red first, then the newest', () => {
  const check = { id: 'c', name: 'lomme.example', url: 'https://lomme.example', enabled: true, state: { status: 'down' as const, since: at(3), last_error: 'timed out' } }
  const found = mattersOf({ ...nothing, rules: [rule({}), rule({ id: 'r2', severity: 'warning', query: { source: 'logs', measure: 'count' }, state: { state: 'firing', value: 900, breaches: [], message: 'logs above 100 (sum over 5m): all 900', since: at(1), evaluated_at: at(0) } })], checks: [check] }, now)
  assert.deepEqual(found.map((m) => m.id), ['c', 'r1', 'r2'])
  assert.equal(wordsOf(found[0]!).sentence, 'lomme.example is down')
})

test('a rule on a metric says which one and how much', () => {
  const metric = (labels: object, message: string) => rule({ query: { source: 'metrics', metric: 'system.filesystem.utilization' }, state: { state: 'firing', value: 0.93, breaches: [{ labels, value: 0.93 }], message, since: at(1), evaluated_at: at(0) } })
  const brief = (r: never) => wordsOf(mattersOf({ ...nothing, rules: [r] }, now)[0]!).brief
  assert.equal(brief(metric({ 'host.name': 'db-1', mountpoint: '/data' }, 'max of system.filesystem.utilization above 90% (max over 10m): db-1 · /data 93%')), 'db-1, /data: 93%')
  assert.equal(brief(metric({}, 'max of system.filesystem.utilization above 90% (max over 10m): all 93%')), '93%')
})
