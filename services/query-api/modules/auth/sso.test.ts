// Single sign-on end to end: the real AuthService and OIDC code against a small identity provider on a local
// port, with an in-memory stand-in for the Redis repository.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { sessionToken } from './controller.ts'
import type { AuthConfig, SsoConfig } from './schema.ts'
import { AuthService, hashPassword } from './service.ts'

// ---------- the identity provider ----------
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const codes = new Map<string, { challenge: string; claims: Record<string, unknown> }>()
let issuer = ''
const idp = createServer(async (req, res) => {
  const url = new URL(req.url!, issuer)
  const send = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (url.pathname === '/.well-known/openid-configuration')
    return send(200, { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks` })
  if (url.pathname === '/jwks') return send(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }] })
  if (url.pathname === '/token') {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const form = new URLSearchParams(raw)
    if (req.headers.authorization !== `Basic ${Buffer.from('opklar:s3cret').toString('base64')}`) return send(401, { error: 'invalid_client' })
    const grant = codes.get(form.get('code') ?? '')
    codes.delete(form.get('code') ?? '')
    const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')
    if (!grant || grant.challenge !== challenge) return send(400, { error: 'invalid_grant' })
    const enc = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')
    const now = Math.floor(Date.now() / 1000)
    const data = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc({ iss: issuer, aud: 'opklar', sub: 's', iat: now, exp: now + 300, ...grant.claims })}`
    return send(200, { id_token: `${data}.${sign('sha256', Buffer.from(data), privateKey).toString('base64url')}`, token_type: 'Bearer' })
  }
  send(404, {})
})

// ---------- the store ----------
function memoryRepo() {
  const kv = new Map<string, string>()
  const users = new Map<string, Record<string, string>>()
  const emails = new Map<string, string>()
  const sessions = new Map<string, Record<string, string>>()
  const projects = new Map<string, { project: Record<string, string>; members: Map<string, string> }>()
  return {
    users,
    projects,
    sessions,
    hit: async () => 1,
    count: async () => 0,
    clear: async () => 0,
    createLink: async (kind: string, digest: string, value: string) => void kv.set(`${kind}:${digest}`, value),
    takeLink: async (kind: string, digest: string) => {
      const v = kv.get(`${kind}:${digest}`) ?? null
      kv.delete(`${kind}:${digest}`)
      return v
    },
    userIdByEmail: async (email: string) => emails.get(email) ?? null,
    claimEmail: async (email: string, id: string) => {
      if (emails.has(email)) return false
      emails.set(email, id)
      return true
    },
    createUser: async (user: Record<string, string>, password: string) => void users.set(user.id!, { ...user, password }),
    user: async (id: string) => users.get(id) ?? null,
    owner: async () => 'owner-id',
    project: async (id: string) => projects.get(id)?.project ?? null,
    projectsOf: async (userId: string) => [...projects.values()].filter((p) => p.members.has(userId)).map((p) => p.project),
    createProject: async (project: Record<string, string>, owner: string) => void projects.set(project.id!, { project, members: new Map([[owner, 'admin']]) }),
    joinProject: async (project: Record<string, string>, userId: string, role: string) => void projects.get(project.id!)!.members.set(userId, role),
    createSession: async (digest: string, s: Record<string, string>) => void sessions.set(digest, s),
    session: async (digest: string) => sessions.get(digest) ?? null,
    touchSession: async () => 0,
  }
}

let repo: ReturnType<typeof memoryRepo>
let sso: SsoConfig
const config = (over: Partial<SsoConfig> = {}): AuthConfig => ({
  signup: 'first',
  secureCookies: true,
  ingestUrl: '',
  grpcUrl: '',
  trustedOrigins: [],
  limits: { signupsPerHour: 10, signinsPerMinute: 20 },
  sso: { ...sso, ...over },
})
const service = (over: Partial<SsoConfig> = {}) => new AuthService(repo as never, config(over), {} as never)

/** What a browser and the provider do between start and finish: the provider issues a code for these claims. */
async function signIn(s: AuthService, claims: Record<string, unknown>, o: { binding?: string; next?: string } = {}) {
  const { url, binding } = await s.ssoStart(o.next ?? '/', 'https://opklar.example/v1/auth/sso/callback', 'https://opklar.example')
  const q = new URL(url).searchParams
  assert.equal(q.get('code_challenge_method'), 'S256')
  const code = `c-${Math.random()}`
  codes.set(code, { challenge: q.get('code_challenge')!, claims: { nonce: q.get('nonce'), ...claims } })
  return { state: q.get('state')!, code, binding, finish: () => s.ssoFinish(q.get('state')!, code, o.binding ?? binding, '127.0.0.1', 'test') }
}

before(async () => {
  await new Promise<void>((ok) => idp.listen(0, '127.0.0.1', ok))
  issuer = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`
  sso = { name: 'Acme SSO', issuer, clientId: 'opklar', clientSecret: 's3cret', domains: ['acme.example'], role: 'viewer', trustMfa: false, only: false }
})
after(() => idp.close())

test('the session cookie: a hardened one, and the one from when Opklar was called Oriel counts until it is replaced', () => {
  const s = service()
  const [now, then] = s.cookie('t1')
  assert.match(now!, /^__Host-opklar_session=t1; Path=\/; HttpOnly; SameSite=Strict; Secure; Max-Age=[1-9]/)
  assert.match(then!, /^__Host-oriel_session=; Path=\/; HttpOnly; SameSite=Strict; Secure; Max-Age=0$/)
  assert.ok(s.cookie(null).every((c) => /_session=; .*Max-Age=0$/.test(c)))
  const read = (cookie?: string) => sessionToken({ headers: { cookie } }, s.cookieName)
  assert.equal(read('a=1; __Host-oriel_session=t0'), 't0')
  assert.equal(read('__Host-oriel_session=t0; __Host-opklar_session=t1'), 't1')
  assert.equal(read('oriel_session=t0; opklar_session=t1'), undefined) // without the prefix anyone could have set it
  assert.equal(read(), undefined)
})

test('an existing account signs in, back to the page it came from', async () => {
  repo = memoryRepo()
  repo.users.set('u1', { id: 'u1', email: 'ann@other.example', name: 'Ann', created_at: '2026-01-01T00:00:00Z', password: 'x' })
  await repo.claimEmail('ann@other.example', 'u1')
  const flow = await signIn(service(), { email: 'Ann@Other.example', email_verified: true }, { next: '/traces?x=1' })
  const done = await flow.finish()
  assert.equal(done.user.id, 'u1')
  assert.equal(done.next, '/traces?x=1')
  assert.match(done.token, /^[A-Za-z0-9_-]{43}$/)
  assert.equal([...repo.sessions.values()][0]?.sso, '1')
})

test('a first sign-in from an allowed domain makes an account in the configured project', async () => {
  repo = memoryRepo()
  await repo.createProject({ id: 'p1', name: 'Clinic', created_at: '' }, 'owner-id')
  const done = await (await signIn(service({ project: 'p1' }), { email: 'bo@acme.example', name: 'Bo' })).finish()
  assert.equal(done.user.email, 'bo@acme.example')
  assert.equal(repo.projects.get('p1')?.members.get(done.user.id), 'viewer')
  // Without a configured project, a project of their own.
  const own = await (await signIn(service(), { email: 'cy@acme.example', email_verified: true })).finish()
  assert.equal((await repo.projectsOf(own.user.id)).length, 1)
})

test('refusals', async () => {
  repo = memoryRepo()
  const s = service()
  await assert.rejects((await signIn(s, { email: 'eve@elsewhere.example', email_verified: true })).finish(), /ask an admin to invite you/)
  await assert.rejects((await signIn(s, { email: 'eve@elsewhere.example' })).finish(), /has not verified/)
  await assert.rejects((await signIn(s, {})).finish(), /email address/)
  await assert.rejects((await signIn(s, { email: 'bo@acme.example' }, { binding: 'someone-else' })).finish(), /another browser/)
  const flow = await signIn(s, { email: 'bo@acme.example' })
  await flow.finish()
  await assert.rejects(s.ssoFinish(flow.state, flow.code, flow.binding, '127.0.0.1'), /expired or was already used/)
})

test('a provider sign-in can count as two-factor, and SSO-only keeps passwords for the owner alone', async () => {
  repo = memoryRepo()
  const trusted = service({ trustMfa: true })
  const done = await (await signIn(trusted, { email: 'di@acme.example' })).finish()
  assert.equal((await trusted.identify(done.token))?.user.two_factor, true)
  const plain = await (await signIn(service(), { email: 'di@acme.example' })).finish()
  assert.equal((await service().identify(plain.token))?.user.two_factor, false)

  const only = service({ only: true })
  const hash = await hashPassword('correct horse battery staple')
  repo.users.set('owner-id', { id: 'owner-id', email: 'own@acme.example', name: 'Owner', created_at: '', password: hash })
  repo.users.set('u9', { id: 'u9', email: 'nine@acme.example', name: 'Nine', created_at: '', password: hash })
  await repo.claimEmail('own@acme.example', 'owner-id')
  await repo.claimEmail('nine@acme.example', 'u9')
  await assert.rejects(only.signin({ email: 'nine@acme.example', password: 'correct horse battery staple' }, '127.0.0.1'), /signs in with Acme SSO/)
  assert.ok((await only.signin({ email: 'own@acme.example', password: 'correct horse battery staple' }, '127.0.0.1')).token)
})
