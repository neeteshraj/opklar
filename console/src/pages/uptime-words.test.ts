import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setDisplay } from '../lib/display.ts'
import { about, brokeAt, type Check, standing, why } from './uptime-words.ts'

const MIN = 60_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const check = (change: object = {}, state: object = {}) =>
  ({
    id: 'a', name: 'The shop', url: 'https://shop.example/health', method: 'GET', interval_seconds: 60, failures: 2, cert_warn_days: 14, enabled: true, locations: ['server', 'oslo'], cert_expires_at: null,
    ...change,
    state: { status: 'up', since: ago(3 * 86_400_000), last_at: ago(20_000), ...state },
  }) as unknown as Check
const stands = (c: Check) => {
  const { tone, words, wrong } = standing(c, (id) => (id === 'oslo' ? 'Oslo' : id))
  return [tone, words.replace(/\u00a0/g, ' '), wrong?.replace(/\u00a0/g, ' ')]
}

test('a check is up only as long as somebody looks and nothing is about to end', () => {
  assert.deepEqual(stands(check()), ['green', 'Up', undefined])
  assert.deepEqual(stands(check({ enabled: false }, { status: 'down' })), ['grey', 'Paused', undefined])
  assert.deepEqual(stands(check({}, { status: 'down', since: ago(24 * MIN), last_error: 'no such host: shop.example' })), ['red', 'Down for 24 min', 'no such host'])
  // Every place it is checked from has gone silent: the last answer was good, but it is old.
  assert.deepEqual(stands(check({}, { last_at: ago(120 * MIN) })), ['amber', 'Up when last checked', 'not checked for 2 h'])
  assert.deepEqual(stands(check({ cert_expires_at: ago(-9.5 * 86_400_000) })), ['amber', 'Up', 'its certificate ends in 9 days'])
  assert.deepEqual(stands(check({}, { status: 'unknown', last_error: 'status 503' })), ['amber', 'Never up yet', 'never up yet: status 503'])
  assert.deepEqual(stands(check({}, { status: 'unknown', last_at: undefined })), ['grey', 'Not checked yet', undefined])
})

test('one place without an answer is said, but not one that has gone silent or was taken off the check', () => {
  const failing = { fails: 2, last_at: ago(20_000), last_error: 'timed out after 10000 ms' }
  assert.deepEqual(stands(check({}, { locations: { oslo: failing } })), ['amber', 'Up', 'Oslo gets no answer: timed out after 10 s'])
  // It comes before a certificate that ends in days.
  assert.equal(stands(check({ cert_expires_at: ago(-9.5 * 86_400_000) }, { locations: { oslo: failing } }))[2], 'Oslo gets no answer: timed out after 10 s')
  assert.equal(stands(check({}, { locations: { oslo: { ...failing, last_at: ago(60 * MIN) } } }))[0], 'green')
  assert.equal(stands(check({ locations: ['server'] }, { locations: { oslo: failing } }))[0], 'green')
})

test('a check says what it does, and a late job since when in the time of the reader', () => {
  setDisplay({ timezone: 'Europe/Oslo', clock: '24h' })
  const job = check({ url: 'heartbeat://backup', interval_seconds: 86_400 })
  assert.equal(about(job), 'A job that calls every day')
  assert.equal(about(check({ url: 'dns://shop.example', dns: { type: 'MX' }, interval_seconds: 300 })).replace(/\u00a0/g, ' '), 'MX record of shop.example, every 5 min')
  assert.match(why('no ping since 2020-06-01 01:31 UTC', job), /^no call since .*1.*03:31$/)
})

test('a reason is said without what the reader knows, and names the step', () => {
  const said = (error: string, url = 'https://shop.example:8443/health') => why(error, check({ url })).replace(/\u00a0/g, ' ')
  assert.equal(said('connection refused by shop.example:8443'), 'connection refused')
  assert.equal(said('no A record for shop.example', 'dns://shop.example'), 'no A record')
  // After a redirect it is another host that fails.
  assert.equal(said('no such host: pay.example'), 'no such host: pay.example')
  assert.equal(said('step 2 (Find trains): status 500, expected 2xx'), 'Find trains: status 500, expected 2xx')
  assert.equal(said('action 3 (click a:not(.old)): a:not(.old) did not appear'), 'a:not(.old) did not appear')
  assert.equal(said('action 2 (goto https://shop.example/cart): could not load: net::ERR_ABORTED'), 'https://shop.example/cart: could not load: net::ERR_ABORTED')
  assert.deepEqual(brokeAt('step 2 (Find trains): status 500, expected 2xx'), { n: 2, error: 'status 500, expected 2xx' })
  assert.equal(brokeAt('no such host: shop.example'), undefined)
})
