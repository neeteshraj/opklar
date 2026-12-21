import assert from 'node:assert/strict'
import { test } from 'node:test'
import Fastify from 'fastify'

// The chart's default trustProxy. Sign-in compares the browser's https Origin with req.protocol, so behind a
// TLS-terminating ingress the scheme must come from X-Forwarded-Proto, and only when a private proxy sent it.
test('the default trustProxy takes https from an in-cluster ingress, never from a public client', async () => {
  const app = Fastify({ trustProxy: 'loopback,linklocal,uniquelocal' })
  app.get('/', async (req) => req.protocol)
  const from = (remoteAddress: string) => app.inject({ url: '/', remoteAddress, headers: { 'x-forwarded-proto': 'https' } }).then((r) => r.body)
  assert.equal(await from('10.42.0.76'), 'https')
  assert.equal(await from('203.0.113.9'), 'http')
})
