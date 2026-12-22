import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { at, check, fill, runSteps, type Step } from './api-check.ts'

// A small API: log in for a token, then read an order with it.
let base = ''
const seen: { path: string; auth?: string; body: string }[] = []
const api = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  seen.push({ path: req.url ?? '', auth: req.headers.authorization, body })
  res.setHeader('content-type', 'application/json')
  if (req.url === '/login' && req.method === 'POST') return res.writeHead(200, { 'x-request-id': 'req-7' }).end(JSON.stringify({ data: { token: 'tok-42' } }))
  if (req.url === '/orders/9' && req.headers.authorization === 'Bearer tok-42') return res.end(JSON.stringify({ id: 9, items: [{ sku: 'A1', qty: 2 }], status: 'paid' }))
  if (req.url === '/slow') return setTimeout(() => res.end('{}'), 500)
  res.writeHead(401).end(JSON.stringify({ error: 'no' }))
})
before(async () => {
  await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`
})
after(() => api.close())

const step = (s: Partial<Step> & { name: string; url: string }): Step => ({ method: 'GET', headers: {}, body: '', expect_status: '2xx', assertions: [], extract: [], ...s })

test('helpers: templates, paths, assertions', () => {
  assert.equal(fill('Bearer {{token}} {{ missing }}', { token: 't' }), 'Bearer t {{ missing }}')
  assert.match(fill('{{$uuid}}', {}), /^[0-9a-f-]{36}$/)
  assert.equal(at({ data: { items: [{ id: 3 }] } }, 'data.items[0].id'), 3)
  assert.equal(at({ a: 1 }, 'a.b.c'), undefined)
  assert.equal(check('paid', { source: 'json', path: 'status', op: 'equals', value: 'paid' }), null)
  assert.equal(check(2, { source: 'json', path: 'qty', op: 'greater_than', value: '5' }), 'json qty is 2, expected over 5')
  assert.equal(check(undefined, { source: 'json', path: 'id', op: 'exists' }), 'json id is missing')
  assert.equal(check('abc', { source: 'body', op: 'matches', value: '^a.c$' }), null)
  assert.equal(check('x', { source: 'body', op: 'matches', value: '(' }), 'the pattern ( is not valid')
})

test('a login, then a read with the token it gave: every step passes', async () => {
  const r = await runSteps(
    [
      step({ name: 'Log in', method: 'POST', url: `${base}/login`, headers: { 'content-type': 'application/json' }, body: '{"user":"probe","at":{{$timestamp}}}', extract: [{ name: 'token', from: 'json', path: 'data.token' }, { name: 'rid', from: 'header', path: 'x-request-id' }] }),
      step({
        name: 'Read the order',
        url: `${base}/orders/9`,
        headers: { authorization: 'Bearer {{token}}', 'x-request-id': '{{rid}}' },
        assertions: [
          { source: 'json', path: 'items[0].sku', op: 'equals', value: 'A1' },
          { source: 'json', path: 'status', op: 'contains', value: 'paid' },
          { source: 'header', path: 'content-type', op: 'contains', value: 'json' },
          { source: 'duration_ms', op: 'less_than', value: '5000' },
        ],
      }),
    ],
    5000,
  )
  assert.equal(r.error, '')
  assert.deepEqual([r.ok, r.status, r.steps.map((s) => s.ok)], [true, 200, [true, true]])
  assert.equal(seen.find((s) => s.path === '/orders/9')?.auth, 'Bearer tok-42')
  assert.match(seen.find((s) => s.path === '/login')!.body, /^\{"user":"probe","at":\d{10}\}$/)
})

test('failures name the step and the reason; later steps do not run', async () => {
  const noToken = await runSteps([step({ name: 'Read the order', url: `${base}/orders/9` }), step({ name: 'Never', url: `${base}/orders/9` })], 5000)
  assert.deepEqual([noToken.ok, noToken.error, noToken.steps.length], [false, 'step 1 (Read the order): status 401, expected 2xx', 1])
  const badJson = await runSteps([step({ name: 'Log in', method: 'POST', url: `${base}/login`, extract: [{ name: 't', from: 'json', path: 'data.nope' }] })], 5000)
  assert.equal(badJson.error, 'step 1 (Log in): could not take t: no json data.nope')
  const slow = await runSteps([step({ name: 'Slow', url: `${base}/slow` })], 200)
  assert.equal(slow.error, 'step 1 (Slow): timed out after 200 ms')
  // A port just freed: nothing listens there.
  const free = createServer()
  await new Promise<void>((ok) => free.listen(0, '127.0.0.1', ok))
  const port = (free.address() as AddressInfo).port
  await new Promise((ok) => free.close(ok))
  const refused = await runSteps([step({ name: 'Nobody', url: `http://127.0.0.1:${port}/` })], 2000)
  assert.equal(refused.error, 'step 1 (Nobody): connection refused')
  const ftp = await runSteps([step({ name: 'Odd', url: 'ftp://example.com/' })], 2000)
  assert.equal(ftp.error, 'step 1 (Odd): not an http(s) URL: ftp:')
})

test('secrets: used as {{secret.name}}, and their values masked in what is reported', async () => {
  const ok = await runSteps([step({ name: 'Read', url: `${base}/orders/9`, headers: { authorization: 'Bearer {{secret.api_token}}' } })], 5000, true, { 'secret.api_token': 'tok-42' })
  assert.equal(ok.ok, true)
  // The token lands in the failure reason (a body that echoes it): reported masked.
  const leak = await runSteps([step({ name: 'Log in', method: 'POST', url: `${base}/login`, assertions: [{ source: 'json', path: 'data.token', op: 'equals', value: 'other' }] })], 5000, true, { 'secret.t': 'tok-42' })
  assert.equal(leak.error, 'step 1 (Log in): json data.token is ••••••, expected other')
})
