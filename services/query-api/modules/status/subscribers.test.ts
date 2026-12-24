// Status page subscriptions end to end: the real StatusService and the real mailer (nodemailer, over SMTP) to
// a minimal SMTP server on a local port, with in-memory stand-ins for the repositories.
import assert from 'node:assert/strict'
import { createServer, type Socket } from 'node:net'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { Notifier } from '../alerts/notifier.ts'
import type { Notice, Page } from './schema.ts'
import { StatusService } from './service.ts'
import type { Subscriber } from './repository.ts'

// ---------- an SMTP server that keeps what it is sent ----------
const inbox: { to: string; data: string }[] = []
const smtp = createServer((socket: Socket) => {
  let to = ''
  let data: string | null = null
  socket.write('220 test ESMTP\r\n')
  let buffer = ''
  socket.on('data', (chunk) => {
    buffer += chunk.toString()
    while (true) {
      if (data !== null) {
        const end = buffer.indexOf('\r\n.\r\n')
        if (end < 0) return
        inbox.push({ to, data: data + buffer.slice(0, end) })
        buffer = buffer.slice(end + 5)
        data = null
        socket.write('250 queued\r\n')
        continue
      }
      const nl = buffer.indexOf('\r\n')
      if (nl < 0) return
      const line = buffer.slice(0, nl)
      buffer = buffer.slice(nl + 2)
      const cmd = line.slice(0, 4).toUpperCase()
      if (cmd === 'EHLO' || cmd === 'HELO') socket.write('250 test\r\n')
      else if (cmd === 'MAIL') socket.write('250 ok\r\n')
      else if (cmd === 'RCPT') {
        to = /<(.+)>/.exec(line)?.[1] ?? ''
        socket.write('250 ok\r\n')
      } else if (cmd === 'DATA') {
        data = ''
        socket.write('354 go on\r\n')
      } else if (cmd === 'QUIT') socket.end('221 bye\r\n')
      else socket.write('250 ok\r\n')
    }
  })
})

// ---------- the stores ----------
const PAGE: Page = { id: 'pg1', project: 'p', title: 'Acme status', slug: 'acme', description: '', components: [{ check_id: 'c1', name: 'API' }], domain: '', subscriptions: true }
const subs = new Map<string, Subscriber>()
const tokens = new Map<string, string>()
const notices: Notice[] = []
const repo = {
  bySlug: async (slug: string) => (slug === PAGE.slug ? PAGE : null),
  byId: async (id: string) => (id === PAGE.id ? PAGE : null),
  list: async () => [PAGE],
  subscriber: async (_p: string, email: string) => subs.get(email) ?? null,
  subscribers: async () => [...subs.values()],
  saveSubscriber: async (_p: string, s: Subscriber) => {
    subs.set(s.email, s)
    tokens.set(s.token, s.email)
  },
  bySubscriberToken: async (t: string) => (tokens.has(t) ? { pageId: PAGE.id, email: tokens.get(t)! } : null),
  removeSubscriber: async (_p: string, s: Subscriber) => {
    subs.delete(s.email)
    tokens.delete(s.token)
  },
  hit: async () => 1,
  notices: async () => notices,
  saveNotice: async (_p: string, n: Notice) => {
    notices.push(n)
  },
}
const uptime = { list: async () => [{ id: 'c1', locations: ['server'] }] }
let service: StatusService

const waitFor = async (n: number) => {
  for (let i = 0; i < 100 && inbox.length < n; i++) await new Promise((ok) => setTimeout(ok, 30))
  assert.equal(inbox.length, n)
}
/**
 * A message as a reader sees it: headers unfolded, and the body's quoted-printable soft breaks and escapes
 * undone. The two apart: undoing quoted-printable in a folded header can eat an "=" where the fold fell.
 */
const readable = (raw: string) => {
  const split = raw.indexOf('\r\n\r\n')
  const headers = raw.slice(0, split).replace(/\r\n[ \t]+/g, ' ')
  const body = raw.slice(split).replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  return headers + body
}

before(async () => {
  await new Promise<void>((ok) => smtp.listen(0, '127.0.0.1', ok))
  const port = (smtp.address() as AddressInfo).port
  const mailer = new Notifier({ smtpUrl: `smtp://127.0.0.1:${port}?ignoreTLS=true`, emailFrom: 'Opklar <status@opklar.example>', publicUrl: 'https://opklar.example' })
  service = new StatusService(repo as never, uptime as never, mailer)
})
after(() => smtp.close())

test('subscribe, confirm, get a post, unsubscribe', async () => {
  await service.subscribe('acme', '  Ann@Example.com ', '10.0.0.1')
  await waitFor(1)
  assert.equal(inbox[0]!.to, 'ann@example.com')
  const confirmLink = /https:\/\/opklar\.example\/status\/acme\/confirm\?t=([A-Za-z0-9_-]+)/.exec(readable(inbox[0]!.data))
  assert.ok(confirmLink, 'the confirmation carries its link')
  assert.match(inbox[0]!.data, /Subject: Confirm your subscription to Acme status/)

  // Nothing goes to an address that has not confirmed.
  await service.createNotice('p', 'pg1', { kind: 'incident', title: 'Early', impact: 'minor', components: [], status: 'investigating', message: 'x' })
  await new Promise((ok) => setTimeout(ok, 200))
  assert.equal(inbox.length, 1)

  assert.equal((await service.confirm('acme', confirmLink[1]!)).title, 'Acme status')
  assert.equal(subs.get('ann@example.com')?.confirmed, true)

  await service.createNotice('p', 'pg1', { kind: 'incident', title: 'Payments failing', impact: 'major', components: ['c1'], status: 'investigating', message: 'Looking into it.' })
  await waitFor(2)
  const post = readable(inbox[1]!.data)
  assert.match(post, /Subject: \[Acme status\] Investigating: Payments failing/)
  assert.match(post, /Affects API/)
  assert.match(post, /List-Unsubscribe: <https:\/\/opklar\.example\/status\/acme\/unsubscribe\?t=/)
  assert.match(post, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/)

  // Asking again once confirmed sends nothing, and says nothing either.
  await service.subscribe('acme', 'ann@example.com', '10.0.0.1')
  await new Promise((ok) => setTimeout(ok, 200))
  assert.equal(inbox.length, 2)

  await assert.rejects(service.unsubscribe('other-page', confirmLink[1]!), /no longer valid/)
  await service.unsubscribe('acme', confirmLink[1]!)
  assert.equal(subs.size, 0)
  await assert.rejects(service.confirm('acme', confirmLink[1]!), /no longer valid/)
})

test('refusals', async () => {
  await assert.rejects(service.subscribe('acme', 'not an address', '10.0.0.2'), /not an email address/)
  await assert.rejects(service.subscribe('nope', 'a@b.co', '10.0.0.2'), /does not take subscriptions/)
  PAGE.subscriptions = false
  await assert.rejects(service.subscribe('acme', 'a@b.co', '10.0.0.2'), /does not take subscriptions/)
  PAGE.subscriptions = true
})
