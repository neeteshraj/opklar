// SCIM provisioning: the real ScimService and AuthService over an in-memory stand-in for the Redis repository.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AuthConfig } from '../auth/schema.ts'
import { AuthService, hashPassword } from '../auth/service.ts'
import { ScimService } from './service.ts'

function memoryRepo() {
  const users = new Map<string, Record<string, string>>()
  const emails = new Map<string, string>()
  const external = new Map<string, string>()
  const sessions = new Map<string, Record<string, string>>()
  const projects = new Map<string, { project: Record<string, string>; members: Map<string, string> }>()
  const repo = {
    users,
    sessions,
    projects,
    owner: async () => 'owner',
    hit: async () => 1,
    count: async () => 0,
    clear: async () => 0,
    user: async (id: string) => users.get(id) ?? null,
    userIdByEmail: async (e: string) => emails.get(e) ?? null,
    claimEmail: async (e: string, id: string) => {
      if (emails.has(e)) return false
      emails.set(e, id)
      return true
    },
    createUser: async (u: Record<string, string>, password: string) => void users.set(u.id!, { ...u, password }),
    setDisabled: async (id: string, at: string | null) => {
      const u = users.get(id)!
      if (at) u.disabled_at = at
      else delete u.disabled_at
    },
    setName: async (id: string, name: string) => {
      users.get(id)!.name = name
    },
    setExternalId: async (id: string, ext: string | null, prev?: string) => {
      if (prev) external.delete(prev)
      if (ext) {
        external.set(ext, id)
        users.get(id)!.external_id = ext
      } else delete users.get(id)!.external_id
    },
    userIdByExternalId: async (ext: string) => external.get(ext) ?? null,
    changeEmail: async (id: string, from: string, to: string) => {
      if (emails.has(to)) return false
      emails.set(to, id)
      emails.delete(from)
      users.get(id)!.email = to
      return true
    },
    allUserIds: async () => [...new Set(emails.values())],
    deleteUser: async (u: Record<string, string>) => {
      users.delete(u.id!)
      emails.delete(u.email!)
      for (const p of projects.values()) p.members.delete(u.id!)
      for (const [d, s] of sessions) if (s.user === u.id) sessions.delete(d)
    },
    deleteSessions: async (id: string) => {
      for (const [d, s] of sessions) if (s.user === id) sessions.delete(d)
    },
    project: async (id: string) => projects.get(id)?.project ?? null,
    projectsOf: async (id: string) => [...projects.values()].filter((p) => p.members.has(id)).map((p) => p.project),
    createProject: async (p: Record<string, string>, owner: string) => void projects.set(p.id!, { project: p, members: new Map([[owner, 'admin']]) }),
    joinProject: async (p: Record<string, string>, id: string, role: string) => void projects.get(p.id!)!.members.set(id, role),
    createSession: async (digest: string, s: Record<string, string>) => void sessions.set(digest, s),
    session: async (digest: string) => sessions.get(digest) ?? null,
    deleteSession: async (digest: string) => void sessions.delete(digest),
    touchSession: async () => 0,
  }
  return repo
}

const BASE = 'https://oriel.example/v1/scim/v2'
function setup(over: Partial<AuthConfig> = {}) {
  const repo = memoryRepo()
  repo.projects.set('p1', { project: { id: 'p1', name: 'Clinic', created_at: '' }, members: new Map() })
  const config: AuthConfig = { signup: 'first', secureCookies: true, ingestUrl: '', grpcUrl: '', trustedOrigins: [], limits: { signupsPerHour: 10, signinsPerMinute: 20 }, scim: { token: 'scim-token-123', project: 'p1', role: 'editor' }, ...over }
  const auth = new AuthService(repo as never, config, {} as never)
  return { repo, auth, scim: new ScimService(repo as never, config, auth) }
}

test('the token: bearer, exact', () => {
  const { scim } = setup()
  assert.equal(scim.authorized('Bearer scim-token-123'), true)
  assert.equal(scim.authorized('bearer scim-token-123'), true)
  assert.equal(scim.authorized('Bearer scim-token-12'), false)
  assert.equal(scim.authorized('scim-token-123'), false)
  assert.equal(scim.authorized(undefined), false)
  assert.equal(setup({ scim: undefined }).scim.authorized('Bearer x'), false)
})

test('provisioning: create in the configured project, find by filter, rename, refuse duplicates', async () => {
  const { scim, repo } = setup()
  const made = await scim.create({ userName: 'Bo@Acme.example', name: { givenName: 'Bo', familyName: 'Lind' }, externalId: 'okta-1', active: true }, BASE)
  assert.equal(made.userName, 'bo@acme.example')
  assert.equal(made.displayName, 'Bo Lind')
  assert.equal(made.externalId, 'okta-1')
  assert.equal(made.active, true)
  assert.equal(made.meta.location, `${BASE}/Users/${made.id}`)
  assert.equal(repo.projects.get('p1')?.members.get(made.id), 'editor')

  for (const filter of ['userName eq "bo@acme.example"', 'externalId eq "okta-1"', 'emails.value eq "BO@acme.example"', `id eq "${made.id}"`]) {
    const found = await scim.list(filter, 1, 100, BASE)
    assert.equal(found.totalResults, 1, filter)
    assert.equal(found.Resources[0]?.id, made.id)
  }
  assert.equal((await scim.list('userName eq "nobody@acme.example"', 1, 100, BASE)).totalResults, 0)
  await assert.rejects(scim.list('userName sw "bo"', 1, 100, BASE), /only "eq" filters/)

  await assert.rejects(scim.create({ userName: 'bo@acme.example' }, BASE), /already has an account/)
  await assert.rejects(scim.create({ userName: 'x@acme.example', externalId: 'okta-1' }, BASE), /already provisioned/)
  await assert.rejects(scim.create({ userName: 'not-an-email' }, BASE), /must be an email address/)

  // Entra: PATCH with a path, capitalised op; Okta: replace without a path.
  await scim.patch(made.id, [{ op: 'Replace', path: 'name.givenName', value: 'Bea' }], BASE)
  assert.equal((await scim.get(made.id, BASE)).displayName, 'Bea Lind')
  await scim.patch(made.id, [{ op: 'replace', value: { userName: 'bea@acme.example', displayName: 'Bea L.' } }], BASE)
  const renamed = await scim.get(made.id, BASE)
  assert.equal(renamed.userName, 'bea@acme.example')
  assert.equal(renamed.displayName, 'Bea L.')
  assert.equal((await scim.list('userName eq "bo@acme.example"', 1, 100, BASE)).totalResults, 0)
  // Paging.
  await scim.create({ userName: 'cy@acme.example' }, BASE)
  const page = await scim.list(undefined, 2, 1, BASE)
  assert.deepEqual([page.totalResults, page.startIndex, page.itemsPerPage], [2, 2, 1])
})

test('deactivation ends sessions and refuses every sign-in; reactivation lets them back; removal deletes', async () => {
  const { scim, repo, auth } = setup()
  const made = await scim.create({ userName: 'di@acme.example' }, BASE)
  repo.users.get(made.id)!.password = await hashPassword('correct horse battery staple')
  const { token } = await auth.signin({ email: 'di@acme.example', password: 'correct horse battery staple' }, '127.0.0.1')
  assert.ok(await auth.identify(token!))

  // Entra sends active as the string "False".
  const off = await scim.patch(made.id, [{ op: 'Replace', path: 'active', value: 'False' }], BASE)
  assert.equal(off.active, false)
  assert.equal(await auth.identify(token!), null)
  assert.equal(repo.sessions.size, 0)
  await assert.rejects(auth.signin({ email: 'di@acme.example', password: 'correct horse battery staple' }, '127.0.0.1'), /deactivated/)

  const on = await scim.replace(made.id, { userName: 'di@acme.example', active: true }, BASE)
  assert.equal(on.active, true)
  assert.ok((await auth.signin({ email: 'di@acme.example', password: 'correct horse battery staple' }, '127.0.0.1')).token)

  await scim.remove(made.id)
  await assert.rejects(scim.get(made.id, BASE), /no user/)
  assert.equal(repo.projects.get('p1')?.members.has(made.id), false)
  assert.equal(await repo.userIdByEmail('di@acme.example'), null)
})

test('the owner cannot be deactivated or removed through SCIM', async () => {
  const { scim, repo } = setup()
  repo.users.set('owner', { id: 'owner', email: 'own@acme.example', name: 'Owner', created_at: '' })
  await assert.rejects(scim.patch('owner', [{ op: 'replace', path: 'active', value: false }], BASE), /owner cannot be deactivated/)
  await assert.rejects(scim.remove('owner'), /owner cannot be removed/)
})
