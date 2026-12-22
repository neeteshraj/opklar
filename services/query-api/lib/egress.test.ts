import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertTarget, blockedAddress } from './egress.ts'
import { probe } from './probe.ts'
import { runSteps } from './api-check.ts'
import { tcpProbe } from './net-check.ts'

test('closed to checks: link-local (cloud metadata) and the metadata names; private and loopback stay open', () => {
  for (const a of ['169.254.169.254', '169.254.0.1', '::ffff:169.254.169.254', 'fe80::1', 'fd00:ec2::254', '100.100.100.200']) assert.ok(blockedAddress(a), a)
  for (const a of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '8.8.8.8', '::1', 'fd12:3456::1']) assert.equal(blockedAddress(a), null, a)
  assert.throws(() => assertTarget('metadata.google.internal'), /metadata service/)
  assert.throws(() => assertTarget('[fd00:ec2::254]'), /metadata service/)
  assert.doesNotThrow(() => assertTarget('example.com'))
})

test('every kind of check refuses the metadata address, before connecting', async () => {
  const http = await probe({ url: 'http://169.254.169.254/latest/meta-data/', method: 'GET', timeout_ms: 2000, expect_status: '2xx', body_contains: '', follow_redirects: true })
  assert.match(http.error, /not allowed: 169\.254\.169\.254 is a link-local address/)
  const steps = await runSteps([{ name: 'creds', method: 'GET', url: 'http://169.254.169.254/latest/meta-data/iam/', headers: {}, body: '', expect_status: '2xx', assertions: [], extract: [] }], 2000, true, {})
  assert.equal(steps.ok, false)
  assert.match(steps.steps[0]!.error, /not allowed/)
  const tcp = await tcpProbe('tcp://169.254.169.254:80', 2000)
  assert.match(tcp.error, /not allowed/)
})
