import assert from 'node:assert/strict'
import { createSocket } from 'node:dgram'
import { createServer } from 'node:net'
import { after, before, test } from 'node:test'
import { dnsProbe, tcpProbe } from './net-check.ts'
import { checkSchema } from '../modules/uptime/schema.ts'

let tcpPort = 0
let closedPort = 0
let dnsPort = 0
const tcp = createServer((s) => s.end())
const dns = createSocket('udp4')

/** Answers every A question with 10.0.0.7 and every other type with no records. */
dns.on('message', (q, from) => {
  let i = 12
  while (q[i]) i += q[i]! + 1
  const qtype = q.readUInt16BE(i + 1)
  const question = q.subarray(12, i + 5)
  const header = Buffer.from(q.subarray(0, 12))
  header.writeUInt16BE(0x8180, 2) // a response, recursion available, no error
  header.writeUInt16BE(qtype === 1 ? 1 : 0, 6) // answers
  header.writeUInt16BE(0, 8)
  header.writeUInt16BE(0, 10)
  const answer = qtype === 1 ? Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 10, 0, 0, 7]) : Buffer.alloc(0)
  dns.send(Buffer.concat([header, question, answer]), from.port, from.address)
})

before(async () => {
  await new Promise<void>((r) => tcp.listen(0, '127.0.0.1', r))
  tcpPort = (tcp.address() as { port: number }).port
  const free = createServer()
  await new Promise<void>((r) => free.listen(0, '127.0.0.1', r))
  closedPort = (free.address() as { port: number }).port
  await new Promise<void>((r) => free.close(() => r()))
  await new Promise<void>((r) => dns.bind(0, '127.0.0.1', r))
  dnsPort = dns.address().port
})
after(() => {
  tcp.close()
  dns.close()
})

test('a TCP check passes when the port accepts, and names the refusal when not', async () => {
  const ok = await tcpProbe(`tcp://127.0.0.1:${tcpPort}`, 2000)
  assert.equal(ok.ok, true)
  const refused = await tcpProbe(`tcp://127.0.0.1:${closedPort}`, 2000)
  assert.equal(refused.ok, false)
  assert.equal(refused.error, `connection refused by 127.0.0.1:${closedPort}`)
})

test('a DNS check passes on an answer, and on the expected one when given', async () => {
  const resolver = `127.0.0.1:${dnsPort}`
  assert.equal((await dnsProbe('dns://shop.example', { type: 'A', expect: '', resolver }, 2000)).ok, true)
  assert.equal((await dnsProbe('dns://shop.example', { type: 'A', expect: '10.0.0.7', resolver }, 2000)).ok, true)
  const wrong = await dnsProbe('dns://shop.example', { type: 'A', expect: '10.0.0.8', resolver }, 2000)
  assert.equal(wrong.ok, false)
  assert.equal(wrong.error, 'A is 10.0.0.7, not “10.0.0.8”')
  const none = await dnsProbe('dns://shop.example', { type: 'MX', expect: '', resolver }, 2000)
  assert.equal(none.ok, false)
  assert.equal(none.error, 'no MX record for shop.example')
})

test('addresses: tcp needs a port, steps and browsers need http, dns gets a lookup by default', () => {
  const base = { name: 'x' }
  assert.equal(checkSchema.safeParse({ ...base, url: 'tcp://db.example.com:5432' }).success, true)
  assert.equal(checkSchema.safeParse({ ...base, url: 'tcp://db.example.com' }).success, false)
  assert.equal(checkSchema.safeParse({ ...base, url: 'ftp://x.example.com' }).success, false)
  assert.equal(checkSchema.safeParse({ ...base, url: 'tcp://db.example.com:5432', browser: {} }).success, false)
  assert.deepEqual(checkSchema.parse({ ...base, url: 'dns://example.com' }).dns, { type: 'A', expect: '', resolver: '' })
  assert.equal(checkSchema.parse({ ...base, url: 'https://example.com', dns: { type: 'MX' } }).dns, null)
})
