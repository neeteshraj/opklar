import assert from 'node:assert/strict'
import { test } from 'node:test'
import { breachesOf, briefOf, detailOf, type Entry, type Incident, sentenceOf, tellOf } from './incident-words.ts'

// A number and its unit are held together by a space that does not break.
const plain = (s: string) => s.replaceAll('\u00a0', ' ')
const says = (message: string, over = false) => plain(sentenceOf(message, over))

test('a message says what is wrong in one sentence', () => {
  assert.equal(says('error rate of payment above 2% (avg over 60m): all 3.04%'), '3.04% of requests to payment fail')
  assert.equal(says('error rate above 5% (min over 5m): payment 7.1%, mail 6% and 2 more', true), '7.1% of requests to payment failed, and 3 more')
  assert.equal(says('p95 latency of search GET /search above 1500ms (avg over 10m): all 2410ms'), 'p95 of search GET /search is at 2.41 s, above 1.5 s')
  assert.equal(says('max of k8s.container.restarts above 2 (max over 10m): images-7c9f4 8'), 'images-7c9f4 is at 8, above 2')
  assert.equal(says('max of system.filesystem.utilization above 90% (max over 10m): db-1 · /var/lib/postgresql 93%'), 'db-1 /var/lib/postgresql is at 93%, above 90%')
  assert.equal(says('max of kafka.consumer_group.lag above 500 (last over 5m): receipts 992', true), 'receipts reached 992, above 500')
  assert.equal(says('error logs of mail above 50 (sum over 10m): all 214'), 'Error logs of mail are at 214, above 50')
  assert.equal(says('requests/s of search below normal by over 5σ (avg over 15m vs the previous 4h): all 0.2/s (normal 3.1/s)'), 'Requests to search are at 0.2/s, normally 3.1/s')
  assert.equal(says('max of process.memory.usage above 1.5 GB (max over 5m): node 2 200 MB'), 'node 2 is at 200 MB, above 1.5 GB')
  assert.equal(says('New exceptions of checkout in the last 15m: SeatTaken in checkout (4), Gone in checkout (1)'), 'SeatTaken in checkout is new, and 1 more')
  assert.equal(says('A deploy made things worse: search 3.2.0 (p95 96ms → 2410ms)'), 'search 3.2.0 made things worse: p95 96 ms to 2.41 s')
  assert.equal(says('Something this page does not know'), 'Something this page does not know')
})

test('what broke a rule is read back from its message', () => {
  assert.deepEqual(breachesOf('max of system.filesystem.utilization above 90% (max over 10m): db-1 · /data 93%', { source: 'metrics', metric: 'x', group_by: ['host', 'mountpoint'] } as never), [{ labels: { host: 'db-1', mountpoint: '/data' }, value: 0.93 }])
  assert.deepEqual(breachesOf('error rate of payment above 2% (avg over 60m): all 3%', { source: 'traces', measure: 'error_rate' } as never), [{ labels: {}, value: 0.03 }])
  assert.deepEqual(breachesOf('New exceptions in the last 15m: A in b (4)', { source: 'exceptions', measure: 'count' } as never), [])
})

test('the timeline names who or what each entry is about', () => {
  const rule = { id: 'r', name: 'Payments are failing', severity: 'critical' }
  const i: Incident = { id: 'r~1', rule_id: 'r', started: '2026-12-23T03:24:35Z', ended: null, end_state: null, first: '', last: '', firings: 1, rule }
  const tells = (kind: Entry['kind'], text: string, about = i) => {
    const t = tellOf({ at: '2026-12-23T03:28:35Z', kind, text, actor: 'ida@lomme.example' }, about, () => 'Ida')
    return plain([t.name, t.words, t.detail].filter(Boolean).join(' | '))
  }
  assert.equal(tells('fired', 'error rate of payment above 2% (avg over 60m): all 3.04%'), 'Payments are failing | began to fire | Error rate of payment above 2% on average over 60 min: 3.04%')
  assert.equal(tells('resolved', 'error rate of payment is not above 2% (avg over 60m)'), 'Payments are failing | is over after 4 min')
  assert.equal(tells('resolved', 'The rule was changed; it is evaluated afresh'), 'Payments are failing | is over after 4 min | The rule was changed; it is evaluated afresh')
  assert.equal(tells('nodata', 'No data for p95 latency of search in the last 10m'), 'Payments are failing | has no data any more | No data for p95 latency of search in the last 10 min')
  assert.equal(tells('action', 'acknowledged it'), 'Ida | took it')
  assert.equal(tells('deploy', 'search 3.2.0 deployed, and made things worse'), 'search 3.2.0 | was deployed, and made things worse')
  assert.equal(tells('exception', 'New: BankTimeout in payment (14): no answer in 400 ms'), 'BankTimeout | is new in payment, 14 times | no answer in 400 ms')
  const down = { ...i, rule_id: 'uptime:c', last: 'https://bank.example/health failed 2 checks in a row: no such host: bank.example', rule: { ...rule, name: 'The bank' } }
  assert.equal(briefOf(down), 'No such host: bank.example')
  assert.equal(tells('fired', down.last, down), 'The bank | went down | https://bank.example/health failed 2 checks in a row: no such host: bank.example')
  assert.equal(plain(detailOf('max of kafka.consumer_group.lag above 500 (last over 5m): receipts 992')), 'Highest kafka.consumer_group.lag above 500 at the latest reading: receipts 992')
})
