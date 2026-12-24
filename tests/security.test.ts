// Attacks on accounts, sessions, keys and the API, run against the live stack (make up).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { INGEST_URL, MAIL_URL, QUERY_URL } from './env.ts'

const QUERY = `${QUERY_URL}`
const INGEST = `${INGEST_URL}`
const ORIGIN = QUERY
const run = crypto.randomUUID().slice(0, 8)
const PASSWORD = 'correct horse battery staple'

type Res = { status: number; body: any; headers: Headers }
async function call(method: string, path: string, opts: { body?: unknown; cookie?: string; origin?: string | null; headers?: Record<string, string>; raw?: string } = {}): Promise<Res> {
  const res = await fetch(`${QUERY}${path}`, {
    method,
    headers: {
      ...(opts.body !== undefined || opts.raw !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
      // Browsers send Origin on every change; the default here is the console's own.
      ...(opts.origin === null ? {} : { origin: opts.origin ?? ORIGIN }),
      ...opts.headers,
    },
    body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
  })
  const text = await res.text()
  let body: any = text
  try {
    body = text ? JSON.parse(text) : null
  } catch {}
  return { status: res.status, body, headers: res.headers }
}
const cookieOf = (res: Res) => res.headers.get('set-cookie')?.split(';')[0] ?? ''
let accounts = 0
async function signup(name = 'Ada') {
  const email = `${name.toLowerCase()}-${run}-${++accounts}@example.com`
  const res = await call('POST', '/v1/auth/signup', { body: { name, email, password: PASSWORD } })
  assert.equal(res.status, 201, JSON.stringify(res.body))
  return { email, cookie: cookieOf(res), ...res.body }
}
/** Mail Mailpit caught for an address, newest first; waits for one with this subject when given. */
async function inbox(to: string, subject?: string) {
  for (let i = 0; i < 50; i++) {
    const found = ((await (await fetch(`${MAIL_URL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json()) as any).messages as { ID: string; Subject: string }[]
    if (!subject || found.some((m) => m.Subject === subject)) return found
    await sleep(200)
  }
  return []
}
const mailText = async (id: string) => ((await (await fetch(`${MAIL_URL}/api/v1/message/${id}`)).json()) as any).Text as string
const CONFIRM = 'Confirm your Opklar email address'
/** The token in the newest confirmation email sent to an address. */
async function confirmToken(to: string) {
  const message = (await inbox(to, CONFIRM)).find((m) => m.Subject === CONFIRM)
  assert.ok(message, `no confirmation email for ${to}`)
  return (await mailText(message!.ID)).match(/http\S+#verify=([A-Za-z0-9_-]{43})/)![1]!
}
async function confirm(account: { email: string }) {
  assert.equal((await call('POST', '/v1/auth/verify', { body: { token: await confirmToken(account.email) } })).status, 204)
}
const redis = (...args: string[]) => execFileSync('docker', ['compose', 'exec', '-T', 'redis', 'redis-cli', ...args], { encoding: 'utf8' }).trim()

test('sign-up: an account, its project and keys, a hardened session cookie; the password only as a scrypt hash', async () => {
  const res = await call('POST', '/v1/auth/signup', { body: { name: 'Grace', email: `Grace-${run}@Example.com`, password: PASSWORD } })
  assert.equal(res.status, 201)
  const cookie = res.headers.get('set-cookie') ?? ''
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /SameSite=Strict/)
  assert.match(cookie, /Path=\//)
  assert.equal(res.body.user.email, `grace-${run}@example.com`) // normalised
  assert.equal(JSON.stringify(res.body).includes(PASSWORD), false)
  assert.equal('password' in res.body.user, false)
  assert.deepEqual(res.body.keys.map((k: any) => k.scope).sort(), ['ingest', 'query'])
  for (const k of res.body.keys) assert.match(k.key, /^opklar_(ingest|query)_[A-Za-z0-9_-]{32}$/)
  const stored = redis('HGET', `user:${res.body.user.id}`, 'password')
  assert.match(stored, /^scrypt\$65536\$8\$1\$/)
  assert.equal(stored.includes(PASSWORD), false)
  // Keys are stored only as hashes too.
  assert.equal(redis('HGET', 'apikeys:ingest', res.body.keys[0].key), '')
  // The same address, in any case, cannot sign up twice.
  assert.equal((await call('POST', '/v1/auth/signup', { body: { name: 'G', email: `GRACE-${run}@example.com`, password: PASSWORD } })).status, 409)
  const me = await call('GET', '/v1/auth/me', { cookie: cookieOf(res) })
  // Its own project; locally also the server's own telemetry (kind "self"), which is not its to manage.
  assert.deepEqual([me.status, me.body.user.name, me.body.projects.filter((p: any) => p.kind !== 'self').length], [200, 'Grace', 1])
  const self = me.body.projects.find((p: any) => p.kind === 'self')
  if (self) {
    // Seen, not managed: no keys, no renaming.
    assert.equal((await call('POST', `/v1/projects/${self.id}/keys`, { cookie: cookieOf(res), body: { name: 'x', scope: 'query' } })).status, 403)
    assert.equal((await call('PUT', `/v1/projects/${self.id}`, { cookie: cookieOf(res), body: { name: 'mine' } })).status, 403)
  }
})

test('sign-up refuses weak passwords, bad input and extra fields (mass assignment)', async () => {
  const email = `weak-${run}@example.com`
  const bad = async (body: object) => (await call('POST', '/v1/auth/signup', { body })).status
  assert.equal(await bad({ name: 'W', email, password: 'short' }), 400)
  assert.equal(await bad({ name: 'W', email, password: 'password1234' }), 400) // common
  assert.equal(await bad({ name: 'W', email, password: 'aaaaaaaaaaaaaaa' }), 400) // too few distinct characters
  assert.equal(await bad({ name: 'W', email, password: `my weak-${run} password` }), 400) // contains the email
  assert.equal(await bad({ name: 'W', email: 'not-an-email', password: PASSWORD }), 400)
  assert.equal(await bad({ name: 'W', email, password: PASSWORD, admin: true }), 400)
  assert.equal(await bad({ name: 'W', email, password: PASSWORD, __proto__: { admin: true }, constructor: { prototype: { admin: true } } }), 400)
  assert.equal(await bad({ name: 'W', email, password: 'x'.repeat(300) }), 400) // bounded hashing cost
  assert.equal((await call('POST', '/v1/auth/signup', { raw: '{"name": "W", "email": ' })).status, 400) // malformed JSON
})

test('sign-in: one answer for a wrong password and an unknown email, in about the same time', async () => {
  const a = await signup()
  const wrong = await call('POST', '/v1/auth/signin', { body: { email: a.email, password: 'not the password' } })
  const unknown = await call('POST', '/v1/auth/signin', { body: { email: `nobody-${run}@example.com`, password: 'not the password' } })
  assert.deepEqual([wrong.status, unknown.status], [401, 401])
  assert.equal(wrong.body.error, unknown.body.error)
  // Timing: both run scrypt, so an attacker cannot tell which addresses exist.
  const time = async (email: string) => {
    const t = performance.now()
    await call('POST', '/v1/auth/signin', { body: { email, password: 'still not it' } })
    return performance.now() - t
  }
  const known: number[] = []
  const missing: number[] = []
  for (let i = 0; i < 3; i++) {
    known.push(await time(a.email))
    missing.push(await time(`ghost-${run}-${i}@example.com`))
  }
  const median = (v: number[]) => v.sort((x, y) => x - y)[1]!
  assert.ok(median(missing) > median(known) / 2 && median(missing) < median(known) * 2, `known ${median(known)}ms, unknown ${median(missing)}ms`)
  const ok = await call('POST', '/v1/auth/signin', { body: { email: a.email.toUpperCase(), password: PASSWORD } })
  assert.equal(ok.status, 200)
})

test('brute force: five failures lock the address for everyone, existing or not, even with the right password', async () => {
  const a = await signup()
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/v1/auth/signin', { body: { email: a.email, password: `guess ${i} guess` } })).status, 401)
  const locked = await call('POST', '/v1/auth/signin', { body: { email: a.email, password: PASSWORD } })
  assert.equal(locked.status, 429)
  // The same for an address with no account: a lockout tells nothing about who has one.
  const ghost = `ghost-lock-${run}@example.com`
  for (let i = 0; i < 5; i++) await call('POST', '/v1/auth/signin', { body: { email: ghost, password: `guess ${i} guess` } })
  const ghostLocked = await call('POST', '/v1/auth/signin', { body: { email: ghost, password: PASSWORD } })
  assert.deepEqual([ghostLocked.status, ghostLocked.body.error], [429, locked.body.error])
})

test('sessions: a planted token is never upgraded, signing out kills the token, a password change ends other sessions', async () => {
  const a = await signup()
  // Fixation: a token the attacker chose stays worthless through sign-in.
  const planted = 'opklar_session=attacker-chosen-token'
  const signin = await call('POST', '/v1/auth/signin', { body: { email: a.email, password: PASSWORD }, cookie: planted })
  assert.notEqual(cookieOf(signin), planted)
  assert.equal((await call('GET', '/v1/auth/me', { cookie: planted })).status, 401)
  // Forged, empty and oversized tokens.
  for (const c of ['opklar_session=', 'opklar_session=x', `opklar_session=${'A'.repeat(5000)}`]) assert.equal((await call('GET', '/v1/auth/me', { cookie: c })).status, 401)
  // Signing out invalidates the token server-side, not just in the browser.
  const second = cookieOf(signin)
  assert.equal((await call('POST', '/v1/auth/signout', { cookie: second })).status, 204)
  assert.equal((await call('GET', '/v1/auth/me', { cookie: second })).status, 401)
  assert.equal((await call('GET', '/v1/services', { cookie: second })).status, 401)
  // A password change ends every other session, keeps this one, and the old password stops working.
  const other = cookieOf(await call('POST', '/v1/auth/signin', { body: { email: a.email, password: PASSWORD } }))
  const next = 'a different long passphrase'
  assert.equal((await call('PUT', '/v1/auth/password', { cookie: a.cookie, body: { current: 'wrong', next } })).status, 403)
  assert.equal((await call('PUT', '/v1/auth/password', { cookie: a.cookie, body: { current: PASSWORD, next } })).status, 204)
  assert.equal((await call('GET', '/v1/auth/me', { cookie: other })).status, 401)
  assert.equal((await call('GET', '/v1/auth/me', { cookie: a.cookie })).status, 200)
  assert.equal((await call('POST', '/v1/auth/signin', { body: { email: a.email, password: PASSWORD } })).status, 401)
  assert.equal((await call('POST', '/v1/auth/signin', { body: { email: a.email, password: next } })).status, 200)
})

test('a session and a project by the names of when Opklar was called Oriel: they count, and end with the sign-out', async () => {
  const a = await signup()
  const former = a.cookie.replace('opklar', 'oriel')
  assert.match(former, /oriel_session=/)
  assert.equal((await call('GET', '/v1/whoami', { cookie: former, headers: { 'x-oriel-project': a.project.id } })).body.project_id, a.project.id)
  // Someone else's project stays closed under this header as under the other.
  const b = await signup('Bob')
  assert.equal((await call('GET', '/v1/whoami', { cookie: former, headers: { 'x-oriel-project': b.project.id } })).status, (await call('GET', '/v1/whoami', { cookie: a.cookie, headers: { 'x-opklar-project': b.project.id } })).status)
  assert.equal((await call('POST', '/v1/auth/signout', { cookie: former, origin: 'https://evil.example' })).status, 403)
  const out = await call('POST', '/v1/auth/signout', { cookie: former })
  assert.equal(out.status, 204)
  assert.deepEqual(out.headers.getSetCookie().map((c) => c.split(';')[0]!.replace('__Host-', '')).sort(), ['opklar_session=', 'oriel_session='])
  assert.equal((await call('GET', '/v1/auth/me', { cookie: former })).status, 401)
})

test('CSRF: cookie-authenticated changes from another origin, or with no origin, are refused', async () => {
  const a = await signup()
  const dashboard = { title: `csrf ${run}`, panels: [] }
  assert.equal((await call('POST', '/v1/dashboards', { cookie: a.cookie, body: dashboard, origin: 'https://evil.example' })).status, 403)
  assert.equal((await call('POST', '/v1/dashboards', { cookie: a.cookie, body: dashboard, origin: 'null' })).status, 403)
  assert.equal((await call('POST', '/v1/dashboards', { cookie: a.cookie, body: dashboard, origin: null })).status, 403)
  assert.equal((await call('DELETE', `/v1/projects/${a.project.id}/keys/${a.keys[0].id}`, { cookie: a.cookie, origin: 'https://evil.example' })).status, 403)
  // Login CSRF: another site cannot sign a visitor in (or up, or out) as anyone.
  const a2 = await signup()
  assert.equal((await call('POST', '/v1/auth/signin', { body: { email: a2.email, password: PASSWORD }, origin: 'https://evil.example' })).status, 403)
  assert.equal((await call('POST', '/v1/auth/signup', { body: { name: 'E', email: `evil-${run}@example.com`, password: PASSWORD }, origin: 'https://evil.example' })).status, 403)
  assert.equal((await call('POST', '/v1/auth/signout', { cookie: a2.cookie, origin: null })).status, 403)
  // A form post cannot carry JSON: other content types never reach the handlers.
  const form = await fetch(`${QUERY}/v1/dashboards`, { method: 'POST', headers: { cookie: a.cookie, origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: 'title=x' })
  assert.equal(form.status, 415)
  assert.equal((await call('POST', '/v1/dashboards', { cookie: a.cookie, body: dashboard })).status, 201)
})

test("one account cannot see or touch another's project, data or keys (IDOR)", async () => {
  const alice = await signup('Alice')
  const mallory = await signup('Mallory')
  const asMallory = { cookie: mallory.cookie, headers: { 'x-opklar-project': alice.project.id } }
  assert.equal((await call('GET', '/v1/services', asMallory)).status, 404)
  assert.equal((await call('GET', '/v1/dashboards', asMallory)).status, 404)
  assert.equal((await call('GET', `/v1/projects/${alice.project.id}/keys`, { cookie: mallory.cookie })).status, 404)
  assert.equal((await call('POST', `/v1/projects/${alice.project.id}/keys`, { cookie: mallory.cookie, body: { name: 'mine now', scope: 'query' } })).status, 404)
  assert.equal((await call('DELETE', `/v1/projects/${alice.project.id}/keys/${alice.keys[0].id}`, { cookie: mallory.cookie })).status, 404)
  assert.equal((await call('PUT', `/v1/projects/${alice.project.id}`, { cookie: mallory.cookie, body: { name: 'owned' } })).status, 404)
  // Alice's data stays hers: a dashboard she saves is invisible from Mallory's project.
  await call('POST', '/v1/dashboards', { cookie: alice.cookie, body: { title: `private ${run}`, panels: [] } })
  const malloryBoards = await call('GET', '/v1/dashboards', { cookie: mallory.cookie })
  assert.equal(malloryBoards.body.dashboards.some((d: any) => d.title === `private ${run}`), false)
  // Her saved views, SLOs and alert silences are hers too.
  const view = (await call('POST', '/v1/views', { cookie: alice.cookie, body: { page: 'logs', name: `private ${run}`, search: {} } })).body
  assert.equal((await call('GET', '/v1/views?page=logs', { cookie: mallory.cookie })).body.views.some((v: any) => v.id === view.id), false)
  assert.equal((await call('DELETE', `/v1/views/${view.id}`, { cookie: mallory.cookie })).status, 404)
  const slo = (await call('POST', '/v1/slos', { cookie: alice.cookie, body: { name: 'mine', service: 'x', kind: 'availability', objective: 0.99, window_days: 7 } })).body
  assert.equal((await call('GET', `/v1/slos/${slo.id}`, { cookie: mallory.cookie })).status, 404)
  assert.equal((await call('DELETE', `/v1/slos/${slo.id}`, { cookie: mallory.cookie })).status, 404)
  const rule = (await call('POST', '/v1/alerts', { cookie: alice.cookie, body: { name: 'mine', query: { source: 'traces', measure: 'rate' }, condition: { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 1 } } })).body
  assert.equal((await call('PUT', `/v1/alerts/${rule.id}/silence`, { cookie: mallory.cookie, body: { minutes: 60 } })).status, 404)
  // And Alice still has her keys.
  assert.equal((await call('GET', `/v1/projects/${alice.project.id}/keys`, { cookie: alice.cookie })).body.keys.length, 2)
})

test('API keys do only their own job, cannot manage keys, and stop working within seconds of being revoked', async () => {
  const a = await signup()
  const ingest = a.keys.find((k: any) => k.scope === 'ingest').key
  const query = a.keys.find((k: any) => k.scope === 'query').key
  const send = (key: string) =>
    fetch(`${INGEST}/v1/logs`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key }, body: JSON.stringify({ resourceLogs: [] }) })
  assert.equal((await send(ingest)).status, 200)
  assert.equal((await send(query)).status, 401) // a query key cannot write
  assert.equal((await call('GET', '/v1/services', { headers: { 'x-api-key': ingest } })).status, 401) // an ingest key cannot read
  assert.equal((await call('GET', '/v1/services', { headers: { 'x-api-key': query } })).status, 200)
  assert.equal((await call('GET', '/v1/projects', { headers: { 'x-api-key': query } })).status, 403) // nor manage keys
  // Revoked: refused once every service's short cache has expired.
  const id = a.keys.find((k: any) => k.scope === 'ingest').id
  assert.equal((await call('DELETE', `/v1/projects/${a.project.id}/keys/${id}`, { cookie: a.cookie })).status, 204)
  await sleep(11_000)
  assert.equal((await send(ingest)).status, 401)
  // A key's secret is never shown again.
  const listed = await call('GET', `/v1/projects/${a.project.id}/keys`, { cookie: a.cookie })
  assert.equal(JSON.stringify(listed.body).includes(query), false)
})

test('injection, oversized bodies and odd input never reach the database as code, and never crash a handler', async () => {
  const a = await signup()
  const evil = ["' OR 1=1 --", "x'); DROP TABLE opklar.spans; --", '{project:String}', '\\', '%00', '😀'.repeat(50)]
  for (const e of evil) {
    for (const path of [
      `/v1/logs?q=${encodeURIComponent(e)}`,
      `/v1/logs?service=${encodeURIComponent(e)}`,
      `/v1/logs?where=${encodeURIComponent(`k:${e}`)}`,
      `/v1/traces?operation=${encodeURIComponent(e)}`,
      `/v1/metrics/${encodeURIComponent(e)}/query?group_by=${encodeURIComponent(e)}`,
      `/v1/exceptions?q=${encodeURIComponent(e)}`,
      `/v1/events/stats?event_name=${encodeURIComponent(e)}&property=${encodeURIComponent(e)}&measure=sum`,
    ]) {
      const res = await call('GET', path, { cookie: a.cookie })
      assert.ok(res.status < 500, `${path} -> ${res.status}`)
    }
  }
  // The tables are all still there.
  assert.equal((await call('GET', '/v1/traces', { cookie: a.cookie })).status, 200)
  assert.equal((await call('POST', '/v1/dashboards', { cookie: a.cookie, raw: JSON.stringify({ title: 'x'.repeat(400_000), panels: [] }) })).status, 413)
  assert.equal((await call('GET', '/v1/exceptions/../../etc/passwd', { cookie: a.cookie })).status, 404)
  assert.equal((await call('GET', `/v1/dashboards/${encodeURIComponent("1' OR '1'='1")}`, { cookie: a.cookie })).status, 404)
})

test('every answer carries security headers; the console forbids foreign scripts and framing', async () => {
  const api = await call('GET', '/v1/auth/config')
  assert.equal(api.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(api.headers.get('x-frame-options'), 'DENY')
  assert.equal(api.headers.get('cache-control'), 'no-store')
  assert.equal(api.headers.get('referrer-policy'), 'no-referrer')
  const page = await fetch(`${QUERY}/console/`)
  const csp = page.headers.get('content-security-policy') ?? ''
  assert.match(csp, /script-src 'self'(;|$)/)
  assert.match(csp, /frame-ancestors 'none'/)
  assert.doesNotMatch(csp, /unsafe-eval/)
  // Stored markup is data: the API returns it as JSON, and the console renders it as text under that policy.
  const a = await signup()
  const title = '<img src=x onerror=alert(1)><script>alert(2)</script>'
  const created = await call('POST', '/v1/dashboards', { cookie: a.cookie, body: { title, panels: [] } })
  assert.equal(created.headers.get('content-type')?.startsWith('application/json'), true)
})

test('email confirmation: a link that works once, from any browser, pointing only at the configured URL', async () => {
  const ada = await signup('Confirm')
  assert.equal(ada.user.verified, false)
  assert.equal((await call('GET', '/v1/auth/me', { cookie: ada.cookie })).body.user.verified, false)
  const message = (await inbox(ada.email, CONFIRM)).find((m) => m.Subject === CONFIRM)!
  const text = await mailText(message.ID)
  assert.ok(text.includes(`${QUERY_URL}/console/#verify=`), text) // the configured public URL only
  const token = await confirmToken(ada.email)
  assert.equal(redis('EXISTS', `verify:${token}`), '0') // stored as a hash
  // Not a guess, not cross-site, not twice; no session needed.
  assert.equal((await call('POST', '/v1/auth/verify', { body: { token: 'x'.repeat(43) } })).status, 400)
  assert.equal((await call('POST', '/v1/auth/verify', { origin: 'https://evil.example', body: { token } })).status, 403)
  assert.equal((await call('POST', '/v1/auth/verify', { body: { token } })).status, 204)
  assert.equal((await call('POST', '/v1/auth/verify', { body: { token } })).status, 400)
  assert.equal((await call('GET', '/v1/auth/me', { cookie: ada.cookie })).body.user.verified, true)
  // Once confirmed, asking again sends nothing.
  assert.equal((await call('POST', '/v1/auth/verify/resend', { cookie: ada.cookie })).status, 202)
  await sleep(500)
  assert.equal((await inbox(ada.email)).filter((m) => m.Subject === CONFIRM).length, 1)

  // Resending needs a session, and is limited so nobody's inbox can be flooded.
  const bob = await signup('Resend')
  assert.equal((await call('POST', '/v1/auth/verify/resend')).status, 401)
  const statuses = []
  for (let i = 0; i < 5; i++) statuses.push((await call('POST', '/v1/auth/verify/resend', { cookie: bob.cookie })).status)
  assert.deepEqual(statuses, [202, 202, 202, 429, 429])
  // Any link sent still works (the newest here).
  await confirm(bob)
  assert.equal((await call('GET', '/v1/auth/me', { cookie: bob.cookie })).body.user.verified, true)
})

test('roles: viewers only read, editors change data, admins manage the project, and a project always keeps an admin', async () => {
  const owner = await signup('Admin')
  await confirm(owner)
  const project = owner.project.id
  const as = (cookie: string) => ({ cookie, headers: { 'x-opklar-project': project } })
  const join = async (name: string, role: string) => {
    const email = `${name.toLowerCase()}-${run}@example.com`
    const invited = await call('POST', `/v1/projects/${project}/invites`, { cookie: owner.cookie, body: { email, role } })
    assert.equal(invited.status, 201, JSON.stringify(invited.body))
    assert.equal(invited.body.role, role)
    const res = await call('POST', '/v1/auth/signup', { body: { name, email, password: PASSWORD, invite: invited.body.invite } })
    assert.equal(res.status, 201)
    return { id: res.body.user.id as string, cookie: cookieOf(res), own: res.body.project.id as string }
  }
  assert.equal((await call('POST', `/v1/projects/${project}/invites`, { cookie: owner.cookie, body: { email: `x-${run}@example.com`, role: 'owner' } })).status, 400)
  const viewer = await join('Viewer', 'viewer')
  const dashboard = { title: 'Mine', panels: [] }

  // A viewer reads everything, and changes nothing: data, keys, members or roles.
  assert.equal((await call('GET', '/v1/services', as(viewer.cookie))).status, 200)
  assert.equal((await call('GET', '/v1/dashboards', as(viewer.cookie))).status, 200)
  assert.equal((await call('GET', `/v1/projects/${project}/members`, { cookie: viewer.cookie })).status, 200)
  assert.equal((await call('POST', '/v1/dashboards', { ...as(viewer.cookie), body: dashboard })).status, 403)
  assert.equal((await call('POST', '/v1/views', { ...as(viewer.cookie), body: { page: 'logs', name: 'v', search: {} } })).status, 403)
  assert.equal((await call('POST', `/v1/projects/${project}/keys`, { cookie: viewer.cookie, body: { name: 'k', scope: 'query' } })).status, 403)
  assert.equal((await call('POST', `/v1/projects/${project}/invites`, { cookie: viewer.cookie, body: { email: `y-${run}@example.com` } })).status, 403)
  assert.equal((await call('PUT', `/v1/projects/${project}/members/${viewer.id}`, { cookie: viewer.cookie, body: { role: 'admin' } })).status, 403)
  assert.equal((await call('DELETE', `/v1/projects/${project}/members/${owner.user.id}`, { cookie: viewer.cookie })).status, 403)
  assert.equal((await call('PUT', `/v1/projects/${project}`, { cookie: viewer.cookie, body: { name: 'Taken over' } })).status, 403)
  // Their own projects are theirs to change.
  assert.equal((await call('POST', '/v1/dashboards', { cookie: viewer.cookie, headers: { 'x-opklar-project': viewer.own }, body: dashboard })).status, 201)

  // An editor changes the project's data, but not who is in it or its keys.
  assert.equal((await call('PUT', `/v1/projects/${project}/members/${viewer.id}`, { cookie: owner.cookie, body: { role: 'editor' } })).status, 204)
  assert.equal((await call('POST', '/v1/dashboards', { ...as(viewer.cookie), body: dashboard })).status, 201)
  assert.equal((await call('POST', `/v1/projects/${project}/keys`, { cookie: viewer.cookie, body: { name: 'k', scope: 'query' } })).status, 403)
  assert.equal((await call('PUT', `/v1/projects/${project}/members/${viewer.id}`, { cookie: viewer.cookie, body: { role: 'admin' } })).status, 403)
  const me = (await call('GET', '/v1/auth/me', { cookie: viewer.cookie })).body
  assert.equal(me.projects.find((p: any) => p.id === project).role, 'editor')

  // The only admin cannot step down or leave; once there is another, they can.
  assert.equal((await call('PUT', `/v1/projects/${project}/members/${owner.user.id}`, { cookie: owner.cookie, body: { role: 'viewer' } })).status, 400)
  assert.equal((await call('DELETE', `/v1/projects/${project}/members/${owner.user.id}`, { cookie: owner.cookie })).status, 400)
  assert.equal((await call('PUT', `/v1/projects/${project}/members/${viewer.id}`, { cookie: owner.cookie, body: { role: 'admin' } })).status, 204)
  assert.equal((await call('PUT', `/v1/projects/${project}/members/${owner.user.id}`, { cookie: owner.cookie, body: { role: 'viewer' } })).status, 204)
  assert.equal((await call('POST', `/v1/projects/${project}/keys`, { cookie: owner.cookie, body: { name: 'k', scope: 'query' } })).status, 403)
  assert.equal((await call('POST', '/v1/dashboards', { ...as(owner.cookie), body: dashboard })).status, 403)
  const roles = Object.fromEntries((await call('GET', `/v1/projects/${project}/members`, { cookie: owner.cookie })).body.members.map((m: any) => [m.id, m.role]))
  assert.deepEqual(roles, { [owner.user.id]: 'viewer', [viewer.id]: 'admin' })
  // Anyone may leave; an outsider sees no project at all.
  const outsider = await signup('Stranger')
  assert.equal((await call('PUT', `/v1/projects/${project}/members/${owner.user.id}`, { cookie: outsider.cookie, body: { role: 'admin' } })).status, 404)
  assert.equal((await call('DELETE', `/v1/projects/${project}/members/${owner.user.id}`, { cookie: owner.cookie })).status, 204)
})

test('custom roles: a project defines roles as sets of scopes, every route checks its scope, and admin cannot be weakened', async () => {
  const owner = await signup('Roles')
  await confirm(owner)
  const project = owner.project.id
  const base = `/v1/projects/${project}/roles`
  const listed = (await call('GET', base, { cookie: owner.cookie })).body
  assert.deepEqual(listed.roles.map((r: any) => r.id), ['viewer', 'editor', 'admin'])
  assert.ok(listed.scopes.some((s: any) => s.id === 'dashboards:write'))

  // A role that may build dashboards and nothing else.
  assert.equal((await call('POST', base, { cookie: owner.cookie, body: { name: 'Analyst', scopes: ['made:up'] } })).status, 400)
  const analyst = await call('POST', base, { cookie: owner.cookie, body: { name: 'Analyst', scopes: ['dashboards:write'] } })
  assert.equal(analyst.status, 201)
  assert.match(analyst.body.id, /^r_[0-9a-f]{8}$/)
  assert.equal((await call('POST', base, { cookie: owner.cookie, body: { name: 'analyst', scopes: [] } })).status, 409)
  assert.equal((await call('POST', `/v1/projects/${project}/invites`, { cookie: owner.cookie, body: { email: `nobody-${run}@example.com`, role: 'r_00000000' } })).status, 400)

  const email = `analyst-${run}@example.com`
  const invited = (await call('POST', `/v1/projects/${project}/invites`, { cookie: owner.cookie, body: { email, role: analyst.body.id } })).body
  const joined = await call('POST', '/v1/auth/signup', { body: { name: 'Analyst', email, password: PASSWORD, invite: invited.invite } })
  const member = { id: joined.body.user.id as string, cookie: cookieOf(joined) }
  const as = { cookie: member.cookie, headers: { 'x-opklar-project': project } }
  const me = (await call('GET', '/v1/auth/me', { cookie: member.cookie })).body.projects.find((p: any) => p.id === project)
  assert.deepEqual([me.role, me.scopes], [analyst.body.id, ['dashboards:write']])
  assert.equal((await call('POST', '/v1/dashboards', { ...as, body: { title: 'Mine', panels: [] } })).status, 201)
  const rule = { name: 'r', query: { source: 'metrics', metric: 'process.cpu.utilization', agg: 'max' }, condition: { type: 'threshold', reduce: 'last', window_minutes: 5, op: 'above', threshold: 1 }, channels: [] }
  const refused = await call('POST', '/v1/alerts', { ...as, body: rule })
  assert.equal(refused.status, 403)
  assert.match(refused.body.error, /alert rules/)
  assert.equal((await call('POST', base, { cookie: member.cookie, body: { name: 'Mine', scopes: ['roles:manage'] } })).status, 403)

  // Changing a role changes what its members may do, at once.
  assert.equal((await call('PUT', `${base}/${analyst.body.id}`, { cookie: owner.cookie, body: { name: 'Analyst', scopes: ['dashboards:write', 'alerts:write'] } })).status, 200)
  assert.equal((await call('POST', '/v1/alerts', { ...as, body: rule })).status, 201)
  assert.equal((await call('PUT', `${base}/${analyst.body.id}`, { cookie: owner.cookie, body: { name: 'Analyst', scopes: [] } })).status, 200)
  assert.equal((await call('POST', '/v1/dashboards', { ...as, body: { title: 'Again', panels: [] } })).status, 403)
  // Built-in roles change what they allow, but admin cannot be weakened and built-ins cannot go.
  assert.equal((await call('PUT', `${base}/admin`, { cookie: owner.cookie, body: { name: 'Admin', scopes: [] } })).status, 400)
  assert.equal((await call('DELETE', `${base}/viewer`, { cookie: owner.cookie })).status, 400)
  const viewerNow = (await call('PUT', `${base}/viewer`, { cookie: owner.cookie, body: { name: 'Renamed', description: 'Reads, and saves views', scopes: ['views:write'] } })).body
  assert.deepEqual([viewerNow.name, viewerNow.scopes], ['Viewer', ['views:write']])
  // A role in use cannot be deleted; once nobody has it, it can.
  assert.equal((await call('DELETE', `${base}/${analyst.body.id}`, { cookie: owner.cookie })).status, 409)
  assert.equal((await call('PUT', `/v1/projects/${project}/members/${member.id}`, { cookie: owner.cookie, body: { role: 'viewer' } })).status, 204)
  assert.equal((await call('POST', '/v1/views', { ...as, body: { page: 'logs', name: 'mine', search: {} } })).status, 201)
  assert.equal((await call('DELETE', `${base}/${analyst.body.id}`, { cookie: owner.cookie })).status, 204)
  // An outsider sees none of it.
  const outsider = await signup('Nosy')
  assert.equal((await call('GET', base, { cookie: outsider.cookie })).status, 404)
  assert.equal((await call('POST', base, { cookie: outsider.cookie, body: { name: 'x', scopes: [] } })).status, 404)
})

// Last: it uses up this address's sign-in attempts for a minute.
test('invitations: for one address, used once, only by a member; a removed member loses access at once', async () => {
  const owner = await signup('Owner')
  const outsider = await signup('Mallory')
  const project = owner.project.id
  const friendEmail = `friend-${run}@example.com`
  // Invitations email any address, so an unconfirmed account cannot send them.
  assert.equal((await call('POST', `/v1/projects/${project}/invites`, { cookie: owner.cookie, body: { email: friendEmail } })).status, 403)
  await confirm(owner)
  // Only a member can invite, list or revoke; to anyone else the project does not exist.
  assert.equal((await call('POST', `/v1/projects/${project}/invites`, { cookie: outsider.cookie, body: { email: friendEmail } })).status, 404)
  assert.equal((await call('GET', `/v1/projects/${project}/invites`, { cookie: outsider.cookie })).status, 404)
  assert.equal((await call('GET', `/v1/projects/${project}/members`, { cookie: outsider.cookie })).status, 404)
  // An API key cannot invite people.
  const queryKey = owner.keys.find((k: any) => k.scope === 'query').key
  assert.equal((await call('POST', `/v1/projects/${project}/invites`, { headers: { 'x-api-key': queryKey }, body: { email: friendEmail } })).status, 403)
  // From another site, the cookie is not enough.
  assert.equal((await call('POST', `/v1/projects/${project}/invites`, { cookie: owner.cookie, origin: 'https://evil.example', body: { email: friendEmail } })).status, 403)

  const invited = await call('POST', `/v1/projects/${project}/invites`, { cookie: owner.cookie, body: { email: friendEmail } })
  assert.equal(invited.status, 201)
  const secret = invited.body.invite as string
  assert.match(secret, /^[A-Za-z0-9_-]{43}$/)
  // Emailed from the configured address, with the same link.
  assert.equal(invited.body.emailed, true)
  let mailed = ''
  for (let i = 0; i < 50 && !mailed; i++) {
    const found = ((await (await fetch(`${MAIL_URL}/api/v1/search?query=${encodeURIComponent(`to:${friendEmail}`)}`)).json()) as any).messages
    if (found.length) mailed = ((await (await fetch(`${MAIL_URL}/api/v1/message/${found[0].ID}`)).json()) as any).Text
    else await sleep(200)
  }
  assert.ok(mailed.includes(`${QUERY_URL}/console/#invite=${secret}`), mailed)
  // Stored only as a hash, and listed without its secret.
  assert.equal(redis('EXISTS', `invite:${secret}`), '0')
  const listed = (await call('GET', `/v1/projects/${project}/invites`, { cookie: owner.cookie })).body.invites
  assert.deepEqual(listed.map((i: any) => i.email), [friendEmail])
  assert.equal(JSON.stringify(listed).includes(secret), false)

  // Someone else's account cannot take it up, and a wrong secret is refused the same way.
  assert.equal((await call('POST', '/v1/auth/invites/accept', { cookie: outsider.cookie, body: { invite: secret } })).status, 404)
  assert.equal((await call('POST', '/v1/auth/invites/accept', { cookie: outsider.cookie, body: { invite: 'x'.repeat(43) } })).status, 404)
  // Signing up under another address with it fails too.
  const wrongSignup = await call('POST', '/v1/auth/signup', { body: { name: 'Eve', email: `eve-${run}@example.com`, password: PASSWORD, invite: secret } })
  assert.equal(wrongSignup.status, 400)
  // The invited address signs up with it and lands in the project.
  const friend = await call('POST', '/v1/auth/signup', { body: { name: 'Friend', email: friendEmail, password: PASSWORD, invite: secret } })
  assert.equal(friend.status, 201)
  assert.equal(friend.body.joined.id, project)
  const friendCookie = cookieOf(friend)
  assert.equal((await call('GET', '/v1/services', { cookie: friendCookie, headers: { 'x-opklar-project': project } })).status, 200)
  // Used once: it cannot be used again, and it is gone from the list.
  assert.equal((await call('POST', '/v1/auth/invites/accept', { cookie: friendCookie, body: { invite: secret } })).status, 404)
  assert.deepEqual((await call('GET', `/v1/projects/${project}/invites`, { cookie: owner.cookie })).body.invites, [])
  // Already a member: no second invitation.
  assert.equal((await call('POST', `/v1/projects/${project}/invites`, { cookie: owner.cookie, body: { email: friendEmail } })).status, 409)
  const members = (await call('GET', `/v1/projects/${project}/members`, { cookie: owner.cookie })).body.members
  assert.deepEqual(members.map((m: any) => m.email).sort(), [owner.email, friendEmail].sort())
  assert.equal(JSON.stringify(members).includes('scrypt'), false)

  // A revoked invitation stops working.
  const second = (await call('POST', `/v1/projects/${project}/invites`, { cookie: owner.cookie, body: { email: outsider.email } })).body
  assert.equal((await call('DELETE', `/v1/projects/${project}/invites/${second.id}`, { cookie: owner.cookie })).status, 204)
  assert.equal((await call('POST', '/v1/auth/invites/accept', { cookie: outsider.cookie, body: { invite: second.invite } })).status, 404)

  // Removed: the project and its data are out of reach at once.
  assert.equal((await call('DELETE', `/v1/projects/${project}/members/${friend.body.user.id}`, { cookie: owner.cookie })).status, 204)
  assert.equal((await call('GET', '/v1/services', { cookie: friendCookie, headers: { 'x-opklar-project': project } })).status, 404)
  // The last member cannot leave.
  assert.equal((await call('DELETE', `/v1/projects/${project}/members/${owner.user.id}`, { cookie: owner.cookie })).status, 400)
})

test('password reset: the same answer for anyone, a link that works once, ends every session, and points only at the configured URL', async () => {
  const ada = await signup('Reset')
  const nobody = `nobody-${run}@example.com`
  const mail = async (to: string) => {
    const res = await fetch(`${MAIL_URL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)
    return ((await res.json()) as any).messages as { ID: string; Subject: string }[]
  }
  // A forged Host and Origin cannot steer where the link points (reset poisoning).
  const forged = { origin: 'http://evil.example', headers: { host: 'evil.example' } }
  assert.equal((await call('POST', '/v1/auth/password/forgot', { ...forged, body: { email: ada.email } })).status, 403)
  const known = await call('POST', '/v1/auth/password/forgot', { body: { email: ada.email } })
  const unknown = await call('POST', '/v1/auth/password/forgot', { body: { email: nobody } })
  assert.deepEqual([known.status, known.body], [unknown.status, unknown.body]) // nothing to tell them apart
  assert.equal(known.status, 202)
  let message: { ID: string } | undefined
  for (let i = 0; i < 50 && !message; i++) {
    message = (await mail(ada.email)).find((m) => m.Subject === 'Reset your Opklar password')
    if (!message) await sleep(200)
  }
  assert.ok(message, 'no reset email arrived')
  assert.deepEqual(await mail(nobody), [])
  const text = ((await (await fetch(`${MAIL_URL}/api/v1/message/${message!.ID}`)).json()) as any).Text as string
  const link = text.match(/http\S+#reset=([A-Za-z0-9_-]{43})/)
  assert.ok(link, text)
  assert.ok(link![0].startsWith(`${QUERY_URL}/console/`), link![0]) // the configured public URL only
  const token = link![1]!
  assert.equal(redis('EXISTS', `reset:${token}`), '0') // stored as a hash

  assert.equal((await call('POST', '/v1/auth/password/reset', { body: { token, password: 'short' } })).status, 400)
  assert.equal((await call('POST', '/v1/auth/password/reset', { body: { token: 'x'.repeat(43), password: 'a brand new passphrase 7' } })).status, 400)
  const next = 'a brand new passphrase 7'
  assert.equal((await call('POST', '/v1/auth/password/reset', { body: { token, password: next } })).status, 204)
  // Once only; every session is over; the old password is dead and the new one works.
  assert.equal((await call('POST', '/v1/auth/password/reset', { body: { token, password: 'another passphrase 99' } })).status, 400)
  assert.equal((await call('GET', '/v1/auth/me', { cookie: ada.cookie })).status, 401)
  assert.equal((await call('POST', '/v1/auth/signin', { body: { email: ada.email, password: PASSWORD } })).status, 401)
  const back = await call('POST', '/v1/auth/signin', { body: { email: ada.email, password: next } })
  assert.equal(back.status, 200)
  assert.equal(back.body.user.verified, true) // the reset link reached the inbox, which confirms it
  // Nobody's inbox can be flooded: past three an hour, no more mail goes out.
  for (let i = 0; i < 4; i++) await call('POST', '/v1/auth/password/forgot', { body: { email: ada.email } })
  await sleep(1000)
  assert.equal((await mail(ada.email)).filter((m) => m.Subject === 'Reset your Opklar password').length, 3)
})

test('one address cannot try sign-ins without limit, and a forged X-Forwarded-For does not reset the count', async () => {
  let limited = 0
  for (let i = 0; i < 70; i++) {
    const res = await call('POST', '/v1/auth/signin', {
      body: { email: `spray-${run}-${i}@example.com`, password: 'spraying passwords' },
      headers: { 'x-forwarded-for': `203.0.113.${i}` },
    })
    if (res.status === 429) limited++
  }
  assert.ok(limited >= 9, `only ${limited} of 70 attempts were limited`)
  // Lift the block this test put on the machine running it, so the next run's browser test can sign in.
  for (const key of redis('--scan', '--pattern', 'limit:signin:ip:*').split('\n').filter(Boolean)) redis('DEL', key)
})
