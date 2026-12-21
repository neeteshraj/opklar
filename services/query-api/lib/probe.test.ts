import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { probe, type ProbeSpec, statusAccepted } from './probe.ts'

let base = ''
const server = createServer((req, res) => {
  if (req.url === '/ok') return res.end('all systems operational')
  if (req.url === '/redirect') return res.writeHead(302, { location: '/ok' }).end()
  if (req.url === '/loop') return res.writeHead(302, { location: '/loop' }).end()
  if (req.url === '/slow') return setTimeout(() => res.end('late'), 500)
  res.writeHead(503).end('down')
})
before(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => server.close())

const spec = (path: string, over: Partial<ProbeSpec> = {}): ProbeSpec => ({ url: base + path, method: 'GET', timeout_ms: 2000, expect_status: '2xx', body_contains: '', follow_redirects: true, ...over })

test('statuses match their expectation', () => {
  assert.ok(statusAccepted(204, '2xx'))
  assert.ok(statusAccepted(301, '2xx,301'))
  assert.ok(statusAccepted(404, '200-204, 404'))
  assert.ok(!statusAccepted(500, '2xx'))
  assert.ok(!statusAccepted(302, '200-299'))
})

test('up, down, redirects, body text and timeouts', async () => {
  const up = await probe(spec('/ok', { body_contains: 'operational' }))
  assert.equal(up.ok, true)
  assert.equal(up.status, 200)
  assert.ok(up.duration_ms > 0)
  assert.equal((await probe(spec('/redirect'))).status, 200)
  assert.equal((await probe(spec('/redirect', { follow_redirects: false }))).ok, false)
  assert.match((await probe(spec('/loop'))).error, /redirects/)
  assert.match((await probe(spec('/ok', { body_contains: 'outage' }))).error, /does not contain/)
  assert.match((await probe(spec('/down'))).error, /status 503/)
  assert.match((await probe(spec('/slow', { timeout_ms: 100 }))).error, /timed out/)
  assert.match((await probe({ ...spec('/'), url: 'http://127.0.0.1:1/' })).error, /refused/)
})
