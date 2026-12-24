import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AlertEvent, AlertRule, AlertState } from '../lib/api.ts'
import { nameFor, printOf, ruleWords, standOf, storyOf, wrongWords } from './alert-words.ts'

const plain = (s: string) => s.replaceAll('\u00a0', ' ')
const over = (reduce: 'avg' | 'max' | 'min' | 'last' | 'sum', threshold: number, window_minutes = 10, op: 'above' | 'below' = 'above') => ({ type: 'threshold', reduce, threshold, window_minutes, op }) as const
const search = { source: 'traces', measure: 'p95', service: ['search'], operation: 'GET /search' } as const
const pods = { source: 'metrics', metric: 'k8s.container.restarts', agg: 'max', group_by: ['k8s.pod.name'] }
const rule = (rest: object, state?: Partial<AlertState>): AlertRule =>
  ({ id: 'r', name: 'A rule', description: '', enabled: true, severity: 'critical', channels: [], silenced_until: null, query: search, condition: over('avg', 1500), state: state ? { state: 'ok', value: null, breaches: [], message: '', since: '2026-12-23T08:00:00Z', evaluated_at: '2026-12-23T08:24:00Z', ...state } : null, ...rest }) as AlertRule

test('a rule reads as one sentence', () => {
  const says = (q: object, c: object) => plain(ruleWords(q as never, c as never))
  assert.equal(says(search, over('avg', 1500)), 'p95 of GET /search in search above 1.5 s, on average over 10 minutes')
  assert.equal(says({ source: 'traces', measure: 'error_rate', group_by: 'service' }, over('min', 0.05, 5)), 'error rate of each service above 5%, for 5 minutes')
  assert.equal(says({ source: 'traces', measure: 'p95', service: ['a', 'b'], group_by: 'operation' }, over('max', 1000, 60)), 'p95 of a and b above 1 s, at any time in an hour, each operation on its own')
  assert.equal(says({ ...pods, where: ['k8s.namespace.name:shop'] }, over('last', 2)), 'highest k8s.container.restarts where k8s.namespace.name is shop above 2, at the latest reading, each k8s.pod.name on its own')
  assert.equal(says({ source: 'logs', measure: 'count', level: ['error'], service: ['mail'] }, over('sum', 10)), 'more than 10 error logs of mail in the last 10 minutes')
  assert.equal(says({ source: 'exceptions', measure: 'count', type: 'BankTimeout', service: ['payment'] }, over('sum', 0, 60)), 'any BankTimeout of payment in the last hour')
  assert.equal(says({ source: 'exceptions', measure: 'count', fingerprint: 'f' }, over('sum', 0, 5)), 'any exception of this kind in the last 5 minutes')
  assert.equal(says({ source: 'logs', measure: 'count', level: ['error'] }, over('sum', 1)), 'more than 1 error log in the last 10 minutes')
  assert.equal(says({ source: 'exceptions', measure: 'count', service: ['checkout'] }, { type: 'new', window_minutes: 15 }), 'a new exception in checkout in the last 15 minutes')
  assert.equal(says({ source: 'traces', measure: 'error_rate' }, { type: 'deploy', window_minutes: 120 }), 'any deployment that made errors or p95 worse in the last 2 hours')
  assert.equal(says({ source: 'traces', measure: 'rate', service: ['search'] }, { type: 'anomaly', reduce: 'avg', window_minutes: 15, direction: 'below', sensitivity: 5, baseline_hours: 4 }), 'requests to search unusually low, on average over 15 minutes, 5σ from the 4 hours before')
  assert.equal(says({ source: 'replays', measure: 'error_free', service: ['web'], group_by: 'release', min_visits: 20 }, over('avg', 0.99, 60, 'below')), 'visits of web free of errors below 99%, over an hour, each release on its own, with at least 20 visits')
  assert.equal(says({ source: 'vitals', metric: 'LCP', page: '/checkout', device: 'mobile' }, over('avg', 2500)), 'p75 of LCP at /checkout on mobile above 2.5 s, on average over 10 minutes')
  assert.equal(says({ source: 'vitals', metric: 'CLS' }, over('avg', 0.1)), 'p75 of CLS above 0.1, on average over 10 minutes')
  assert.equal(says({ source: 'uptime', measure: 'duration_ms', stat: 'p95', group_by: 'check' }, over('max', 500)), 'p95 of the time taken above 500 ms, at any time in 10 minutes, each check on its own')
  assert.equal(says({ source: 'uptime', measure: 'failed_share', check: ['id'] }, over('avg', 0.1)), 'share of failed runs of one check above 10%, on average over 10 minutes')
  // While one types, a number may be missing.
  assert.equal(says(search, over('avg', Number.NaN, Number.NaN)), 'p95 of GET /search in search above …, on average over … minutes')
  assert.equal(nameFor({ source: 'traces', measure: 'error_rate', service: ['payment'] }, over('avg', 0.02), printOf({ source: 'traces', measure: 'error_rate' }).limit), 'Error rate of payment above 2%')
})

test('what is wrong is said with the number', () => {
  const pod = rule({ query: pods, condition: over('max', 2) }, { state: 'firing', value: 8, breaches: [{ labels: { 'k8s.pod.name': 'images-7c9f4' }, value: 8 }] })
  assert.equal(wrongWords(pod), 'images-7c9f4 is at 8, above 2')
  const disk = { ...pod, condition: over('max', 0.9), state: { ...pod.state!, value: 0.93, breaches: [{ labels: { host: 'db-1', mountpoint: '/data' }, value: 0.93 }] } }
  assert.equal(wrongWords(disk, printOf(disk.query, '1')), 'db-1, /data is at 93%, above 90%')
  assert.equal(plain(wrongWords(rule({}, { state: 'firing', value: 2440, breaches: [{ labels: {}, value: 2440 }] }))), 'p95 of GET /search in search is at 2.44 s, above 1.5 s')
  const fresh = { query: { source: 'exceptions', measure: 'count' }, condition: { type: 'new', window_minutes: 15 } }
  assert.equal(wrongWords(rule(fresh, { state: 'firing', value: 1, breaches: [{ labels: { group: 'SeatTaken in checkout', fingerprint: 'f' }, value: 4 }] })), 'SeatTaken in checkout is new')
  const logs = (value: number, op?: 'below') => wrongWords(rule({ query: { source: 'logs', measure: 'count' }, condition: over('sum', 50, 10, op) }, { state: 'firing', value, breaches: [{ labels: {}, value }] }))
  assert.deepEqual([logs(214), logs(1, 'below'), logs(0, 'below')], ['214 logs in the last 10 minutes', '1 log in the last 10 minutes', 'No logs in the last 10 minutes'])
})

test('what needs someone comes first in the list', () => {
  const now = Date.parse('2026-12-23T08:24:00Z')
  const stands = (r: AlertRule) => { const { rank, tone, words } = standOf(r, now); return [rank, tone, plain(words)] }
  assert.deepEqual(stands(rule({}, { state: 'firing' })), [0, 'red', 'for 24 min'])
  assert.deepEqual(stands(rule({ severity: 'warning' }, { state: 'firing' })), [0, 'amber', 'for 24 min'])
  assert.match(String(stands(rule({ silenced_until: '2026-12-23T09:00:00Z' }, { state: 'firing' })).join()), /^1,amber,silenced until \d/)
  assert.deepEqual(stands(rule({}, { state: 'nodata' })), [2, 'grey', 'no data for 24 min'])
  assert.deepEqual(stands(rule({}, {})), [3, 'green', 'quiet'])
  assert.deepEqual(stands(rule({ enabled: false })), [4, 'grey', 'switched off'])
})

test('the history says what happened, and how long it took', () => {
  const e = (at: string, state: AlertEvent['state'], message: string, value: number | null = null, rule_id = 'r'): AlertEvent => ({ rule_id, at: `2026-12-23T${at}:00Z`, state, message, value })
  const lines = storyOf(
    [
      e('09:00', 'ok', 'The rule was changed; it is evaluated afresh'),
      e('08:50', 'ok', 'p95 latency of x is not above 1500ms (avg over 10m)', null, 'other'),
      e('08:40', 'firing', 'max of restarts above 2 (max over 10m): a 3, b · c 4'),
      e('08:30', 'firing', 'max of restarts above 2 (max over 10m): a 3'),
      e('08:20', 'nodata', 'Could not evaluate: too many series'),
      e('08:10', 'firing', 'p95 latency of x above 1500ms (avg over 10m): all 2410ms', 2410, 'other'),
    ],
    (x) => (x.rule_id === 'other' ? { rule: rule({}), print: printOf(search).value } : undefined),
  )
  assert.deepEqual(lines.map((l) => [l.tone, plain(l.words)]), [
    ['green', 'is over after 30 min, the rule was changed'],
    ['green', 'is over after 40 min'],
    ['amber', 'fires for more: a 3, b, c 4'],
    ['amber', 'began to fire: a 3'],
    ['grey', 'could not be checked: too many series'],
    ['red', 'began to fire at 2.41 s'],
  ])
})

test('a count of nothing is quiet, whichever way the server says it', () => {
  const logs = { query: { source: 'logs', measure: 'count', level: ['error'] }, condition: over('sum', 10) }
  const nothing = { state: 'nodata', message: 'No data for error logs in the last 10m' } as const
  const words = (rest: object, state: Partial<AlertState>) => standOf(rule(rest, state), Date.parse('2026-12-23T08:24:00Z')).words.replace(/\d.*/, '')
  assert.equal(words(logs, nothing), 'quiet')
  assert.equal(words({ ...logs, condition: over('sum', 10, 10, 'below') }, nothing), 'no data for ')
  assert.equal(words(logs, { ...nothing, message: 'Could not evaluate: too many series' }), 'no data for ')
  assert.equal(words(logs, { ...nothing, message: `${nothing.message}, nor anything else from the project` }), 'no data for ')
  assert.equal(words({}, nothing), 'no data for ')
  const at = (hour: number, state: AlertEvent['state']): AlertEvent => ({ at: `2026-12-23T0${hour}:00:00Z`, state, value: null, message: state === 'firing' ? 'error logs above 10 (sum over 10m): all 14' : 'No data for error logs in the last 10m' })
  const story = (states: AlertEvent['state'][]) => storyOf(states.map((s, i) => at(9 - i, s)), () => ({ rule: rule(logs), print: String })).map((l) => l.words.replace('\u00a0', ' '))
  assert.deepEqual(story(['ok', 'nodata', 'firing', 'nodata']), ['is over after 1 h', 'began to fire at null'])
})
