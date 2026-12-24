// SCIM provisioning: the real ScimService and AuthService over an in-memory stand-in for the Redis repository.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AuthConfig } from '../auth/schema.ts'
import { AuthService, hashPassword } from '../auth/service.ts'
import { parseScimGroups } from './groups.ts'
import { ScimService } from './service.ts'

function memoryGroups() {
  const groups = new Map<string, Record<string, string>>()
  const members = new Map<string, Set<string>>()
  const managed = new Set<string>()
  let saved: Record<string, unknown> = {}
  const of = (id: string) => members.get(id) ?? members.set(id, new Set()).get(id)!
  return {
    group: async (id: string) => groups.get(id) ?? null,
    groupIds: async () => [...groups.keys()].sort(),
    saveGroup: async (g: Record<string, string>) => {
      const { externalId, ...rest } = g
      groups.set(g.id!, externalId ? { ...rest, externalId } : rest)
    },
    deleteGroup: async (id: string) => {
      groups.delete(id)
      members.delete(id)
    },
    members: async (id: string) => [...of(id)],
    addMembers: async (id: string, users: string[]) => {
      for (const u of users) of(id).add(u)
    },
    removeMembers: async (id: string, users: string[]) => {
      for (const u of users) of(id).delete(u)
    },
    groupsOf: async (uid: string) => [...members].filter(([, m]) => m.has(uid)).map(([g]) => g),
    forgetUser: async (uid: string) => {
      for (const m of members.values()) m.delete(uid)
    },
    mappings: async () => saved,
    saveMappings: async (m: Record<string, unknown>) => {
      saved = m
    },
    isManaged: async (p: string, uid: string) => managed.has(`${p}/${uid}`),
    setManaged: async (p: string, uid: string, on: boolean) => {
      if (on) managed.add(`${p}/${uid}`)
      else managed.delete(`${p}/${uid}`)
    },
  }
}

function memoryRepo() {
  const users = new Map<string, Record<string, string>>()
  const emails = new Map<string, string>()
  const external = new Map<string, string>()
  const sessions = new Map<string, Record<string, string>>()
  const projects = new Map<string, { project: Record<string, string>; members: Map<string, string> }>()
  const roleDefs = new Map<string, Record<string, { id: string; name: string; description: string; scopes: string[] }>>()
  const repo = {
    roleDefs: async (p: string) => roleDefs.get(p) ?? {},
    customRoles: roleDefs,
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
    isMember: async (p: string, id: string) => projects.get(p)?.members.has(id) ?? false,
    role: async (p: string, id: string) => projects.get(p)?.members.get(id) ?? 'admin',
    setRole: async (p: string, id: string, role: string) => void projects.get(p)!.members.set(id, role),
    leaveProject: async (p: string, id: string) => void projects.get(p)?.members.delete(id),
    createSession: async (digest: string, s: Record<string, string>) => void sessions.set(digest, s),
    session: async (digest: string) => sessions.get(digest) ?? null,
    deleteSession: async (digest: string) => void sessions.delete(digest),
    touchSession: async () => 0,
  }
  return repo
}

const BASE = 'https://opklar.example/v1/scim/v2'
function setup(over: Partial<AuthConfig> = {}) {
  const repo = memoryRepo()
  repo.projects.set('p1', { project: { id: 'p1', name: 'Clinic', created_at: '' }, members: new Map() })
  repo.projects.set('p2', { project: { id: 'p2', name: 'Lab', created_at: '' }, members: new Map() })
  const config: AuthConfig = { signup: 'first', secureCookies: true, ingestUrl: '', grpcUrl: '', trustedOrigins: [], limits: { signupsPerHour: 10, signinsPerMinute: 20 }, scim: { token: 'scim-token-123', project: 'p1', role: 'editor', groups: { 'opklar admins': [{ project: 'p2', role: 'admin' }], 'lab staff': [{ project: 'p2', role: 'viewer' }] } }, ...over }
  const auth = new AuthService(repo as never, config, {} as never)
  return { repo, auth, scim: new ScimService(repo as never, config, auth, memoryGroups() as never) }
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

test('groups: mapped names grant project roles, the strongest wins, and sync takes away only what it gave', async () => {
  const { scim, repo } = setup()
  const p2 = () => repo.projects.get('p2')!.members
  const bo = (await scim.create({ userName: 'bo@acme.example' }, BASE)).id
  const cy = (await scim.create({ userName: 'cy@acme.example' }, BASE)).id
  const di = (await scim.create({ userName: 'di@acme.example' }, BASE)).id
  // Di was in the lab before groups: an admin added them by hand.
  p2().set(di, 'viewer')

  const staff = await scim.createGroup({ displayName: 'Lab Staff', members: [{ value: bo }, { value: 'no-such-user' }] }, BASE)
  assert.deepEqual(staff.members?.map((m) => m.value), [bo])
  assert.equal(p2().get(bo), 'viewer')
  await assert.rejects(scim.createGroup({ displayName: 'lab staff' }, BASE), /exists/)

  // Okta: add members by value; the strongest of a person's groups wins.
  const admins = await scim.createGroup({ displayName: 'Opklar Admins' }, BASE)
  await scim.patchGroup(admins.id, [{ op: 'add', path: 'members', value: [{ value: bo }, { value: cy }, { value: di }] }], BASE)
  assert.deepEqual([p2().get(bo), p2().get(cy), p2().get(di)], ['admin', 'admin', 'admin'])

  // Entra: remove by filter path, and capitalised ops.
  await scim.patchGroup(admins.id, [{ op: 'Remove', path: `members[value eq "${bo}"]` }, { op: 'Remove', path: 'members', value: [{ value: cy }, { value: di }] }], BASE)
  assert.equal(p2().get(bo), 'viewer') // still lab staff
  assert.equal(p2().has(cy), false) // group sync added them, and took them out
  assert.equal(p2().get(di), 'admin') // added by hand: kept, though no group names them now

  // Renamed to a name with no mapping: its members lose what it gave.
  await scim.patchGroup(staff.id, [{ op: 'replace', value: { displayName: 'Former staff' } }], BASE)
  assert.equal(p2().has(bo), false)
  const found = await scim.listGroups('displayName eq "former STAFF"', 1, 10, BASE, false)
  assert.equal(found.totalResults, 1)
  assert.equal('members' in found.Resources[0]!, false)

  // PUT replaces members; deleting a group takes away its roles.
  await scim.replaceGroup(admins.id, { displayName: 'Opklar Admins', members: [{ value: cy }] }, BASE)
  assert.equal(p2().get(cy), 'admin')
  await scim.removeGroup(admins.id)
  assert.equal(p2().has(cy), false)
  await assert.rejects(scim.getGroup(admins.id, BASE), /no group/)

  // A removed user leaves their groups.
  const g = await scim.createGroup({ displayName: 'Lab Staff', members: [{ value: cy }] }, BASE)
  await scim.remove(cy)
  assert.deepEqual((await scim.getGroup(g.id, BASE)).members, [])
})

test('groups never take the owner out of a project', async () => {
  const { scim, repo } = setup()
  repo.users.set('owner', { id: 'owner', email: 'own@acme.example', name: 'Owner', created_at: '' })
  const g = await scim.createGroup({ displayName: 'Opklar Admins', members: [{ value: 'owner' }] }, BASE)
  assert.equal(repo.projects.get('p2')!.members.get('owner'), 'admin')
  await scim.removeGroup(g.id)
  assert.equal(repo.projects.get('p2')!.members.has('owner'), true)
})

test('SCIM_GROUPS: names to project roles', () => {
  assert.deepEqual(parseScimGroups('Opklar Admins=p1:admin,p2:editor; Lab=p2:viewer'), {
    'opklar admins': [
      { project: 'p1', role: 'admin' },
      { project: 'p2', role: 'editor' },
    ],
    lab: [{ project: 'p2', role: 'viewer' }],
  })
  assert.deepEqual(parseScimGroups(''), {})
  assert.deepEqual(parseScimGroups('X=p1:r_oncall'), { x: [{ project: 'p1', role: 'r_oncall' }] })
  assert.throws(() => parseScimGroups('X=p1:Bad Role'), /is not project:role/)
})

test('mappings from the console: owner only, checked, in place of the setting for that group, applied at once', async () => {
  const { scim, repo } = setup()
  repo.users.set('owner', { id: 'owner', email: 'own@acme.example', name: 'Owner', created_at: '' })
  const bo = (await scim.create({ userName: 'bo@acme.example' }, BASE)).id
  await scim.createGroup({ displayName: 'Lab Staff', members: [{ value: bo }] }, BASE)
  await scim.createGroup({ displayName: 'Night shift' }, BASE)
  assert.equal(repo.projects.get('p2')!.members.get(bo), 'viewer')

  await assert.rejects(scim.saveMappings(bo, { 'lab staff': [{ project: 'p2', role: 'admin' }] }), /only this server's owner/)
  await assert.rejects(scim.saveMappings('owner', { 'lab staff': [{ project: 'nope', role: 'admin' }] }), /no project nope/)

  const view = await scim.saveMappings('owner', { 'Lab Staff ': [{ project: 'p2', role: 'editor' }, { project: 'p1', role: 'viewer' }] })
  // The console's grant replaced the setting's, for everyone in the group, at once.
  assert.equal(repo.projects.get('p2')!.members.get(bo), 'editor')
  assert.deepEqual(Object.keys(view.mappings), ['lab staff'])
  const lab = view.groups.find((g) => g.name === 'Lab Staff')!
  assert.deepEqual([lab.members, lab.from, lab.grants.length], [1, 'console', 2])
  assert.deepEqual(view.groups.find((g) => g.name === 'Night shift')?.from, null)
  assert.equal(view.can_edit, true)
  assert.equal((await scim.view(bo)).can_edit, false)

  // Cleared: back to the setting's grant.
  await scim.saveMappings('owner', {})
  assert.equal(repo.projects.get('p2')!.members.get(bo), 'viewer')
})

test('custom roles: mapped like built-in ones, the strongest by what it allows, refused if the project lacks it', async () => {
  const { scim, repo } = setup()
  repo.users.set('owner', { id: 'owner', email: 'own@acme.example', name: 'Owner', created_at: '' })
  repo.customRoles.set('p2', { r_oncall: { id: 'r_oncall', name: 'On call', description: '', scopes: ['alerts:write', 'exceptions:triage'] } })
  const bo = (await scim.create({ userName: 'bo@acme.example' }, BASE)).id
  const night = await scim.createGroup({ displayName: 'Night shift', members: [{ value: bo }] }, BASE)
  await scim.createGroup({ displayName: 'Lab Staff', members: [{ value: bo }] }, BASE)

  await assert.rejects(scim.saveMappings('owner', { 'night shift': [{ project: 'p2', role: 'r_missing' }] }), /has no role r_missing/)
  // On call (two permissions) beats Lab Staff's viewer (none).
  const view = await scim.saveMappings('owner', { 'night shift': [{ project: 'p2', role: 'r_oncall' }] })
  assert.equal(repo.projects.get('p2')!.members.get(bo), 'r_oncall')
  assert.deepEqual(
    view.projects.find((p) => p.id === 'p2')?.roles.map((r) => r.id),
    ['viewer', 'editor', 'admin', 'r_oncall'],
  )
  // Editor (seven) beats On call.
  await scim.saveMappings('owner', { 'night shift': [{ project: 'p2', role: 'r_oncall' }], 'lab staff': [{ project: 'p2', role: 'editor' }] })
  assert.equal(repo.projects.get('p2')!.members.get(bo), 'editor')
  // A role the project deleted since grants nothing: Bo keeps what Lab Staff gives.
  await scim.saveMappings('owner', { 'night shift': [{ project: 'p2', role: 'r_oncall' }] })
  repo.customRoles.set('p2', {})
  await scim.patchGroup(night.id, [{ op: 'replace', value: { displayName: 'Night shift' } }], BASE)
  await scim.patchGroup(night.id, [{ op: 'add', path: 'members', value: [{ value: bo }] }], BASE)
  assert.equal(repo.projects.get('p2')!.members.get(bo), 'viewer')
})
