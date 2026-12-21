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

test('every probe of an HTTPS address reads the certificate, even when probed again later', async () => {
  const { createServer: createTls } = await import('node:https')
  const { execFileSync } = await import('node:child_process')
  const { mkdtempSync, readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'probe-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=127.0.0.1', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' })
  const tls = createTls({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (_req, res) => res.end('ok'))
  // Idle connections close quickly, so a later probe opens a new one, where a cached TLS session would resume.
  tls.keepAliveTimeout = 50
  await new Promise<void>((ok) => tls.listen(0, '127.0.0.1', ok))
  const url = `https://127.0.0.1:${(tls.address() as AddressInfo).port}/`
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
  try {
    for (let i = 0; i < 3; i++) {
      const r = await probe({ ...spec('/'), url })
      assert.ok(r.cert_expires_at, `probe ${i} read no certificate: ${r.error}`)
      assert.ok(Math.abs(Date.parse(r.cert_expires_at!) - (Date.now() + 30 * 86_400_000)) < 2 * 86_400_000)
      // Long enough for an idle connection to close, so the next probe would resume the session.
      await new Promise((ok) => setTimeout(ok, 300))
    }
  } finally {
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
    tls.close()
  }
})
