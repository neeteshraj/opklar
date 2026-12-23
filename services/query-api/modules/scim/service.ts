// SCIM 2.0 provisioning (RFC 7643/7644): the identity provider creates accounts, keeps names and addresses
// current, deactivates people (no sign-in, sessions ended) and removes them; and keeps groups, which the server
// maps to project roles (SCIM_GROUPS).
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { Service } from '../../../shared/di.ts'
import { log } from '../../../shared/runtime.ts'
import { AccountRepository, type StoredUser } from '../auth/repository.ts'
import { AUTH_CONFIG, type AuthConfig } from '../auth/schema.ts'
import { AuthService, hashPassword } from '../auth/service.ts'
import { type Grant, ScimRepository, type StoredGroup } from './repository.ts'
import { fail } from '../../../shared/validation.ts'

export const USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User'
export const GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group'
const LIST_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:ListResponse'
export const ERROR_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:Error'
const MAX_COUNT = 200

/** A SCIM error: the status, and scimType where the spec names one (uniqueness, invalidFilter...). */
export class ScimError extends Error {
  readonly status: number
  readonly scimType?: string
  constructor(status: number, detail: string, scimType?: string) {
    super(detail)
    this.status = status
    this.scimType = scimType
  }
}

export type ScimUserInput = {
  userName?: string
  externalId?: string | null
  displayName?: string
  name?: { formatted?: string; givenName?: string; familyName?: string }
  emails?: { value?: string; primary?: boolean | string }[]
  active?: boolean | string
}

const email = (v: unknown) => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 254 ? s : ''
}
/** Entra sends "False" and "True" as strings. */
const bool = (v: unknown) => v === true || (typeof v === 'string' && v.toLowerCase() === 'true')
const displayOf = (u: ScimUserInput) =>
  (u.displayName?.trim() || u.name?.formatted?.trim() || [u.name?.givenName, u.name?.familyName].filter(Boolean).join(' ').trim() || '').slice(0, 100)
const addressOf = (u: ScimUserInput) => email(u.userName) || email(u.emails?.find((e) => bool(e.primary))?.value) || email(u.emails?.[0]?.value)

@Service(AccountRepository, AUTH_CONFIG, AuthService, ScimRepository)
export class ScimService {
  private readonly repo: AccountRepository
  private readonly config: AuthConfig
  private readonly auth: AuthService
  private readonly groups: ScimRepository

  constructor(repo: AccountRepository, config: AuthConfig, auth: AuthService, groups: ScimRepository) {
    this.repo = repo
    this.config = config
    this.auth = auth
    this.groups = groups
  }

  get enabled() {
    return !!this.config.scim
  }

  /** The bearer token, compared in constant time. */
  authorized(header: string | undefined) {
    const token = this.config.scim?.token
    const given = /^Bearer (.+)$/i.exec(header ?? '')?.[1] ?? ''
    if (!token || !given) return false
    const [a, b] = [Buffer.from(token), Buffer.from(given)]
    return a.length === b.length && timingSafeEqual(a, b)
  }

  resource(u: StoredUser, base: string) {
    const [givenName, ...rest] = (u.name ?? '').split(' ')
    return {
      schemas: [USER_SCHEMA],
      id: u.id,
      ...(u.external_id ? { externalId: u.external_id } : {}),
      userName: u.email,
      displayName: u.name,
      name: { formatted: u.name, givenName, familyName: rest.join(' ') },
      emails: [{ value: u.email, primary: true, type: 'work' }],
      active: !u.disabled_at,
      meta: { resourceType: 'User', created: u.created_at, location: `${base}/Users/${u.id}` },
    }
  }

  private async find(id: string) {
    const u = await this.repo.user(id)
    if (!u) throw new ScimError(404, `no user ${id}`)
    return u
  }

  async get(id: string, base: string) {
    return this.resource(await this.find(id), base)
  }

  /** Lists users, or those a filter names: userName, emails.value, externalId or id, with eq. */
  async list(filter: string | undefined, startIndex: number, count: number, base: string) {
    let ids: string[]
    if (filter?.trim()) {
      const m = /^\s*(userName|emails(?:\.value)?|emails\[type eq "work"\]\.value|externalId|id)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(filter)
      if (!m) throw new ScimError(400, 'only "eq" filters on userName, emails.value, externalId or id are supported', 'invalidFilter')
      const [attr, value] = [m[1]!.toLowerCase(), m[2]!.replace(/\\(.)/g, '$1')]
      const id = attr === 'externalid' ? await this.repo.userIdByExternalId(value) : attr === 'id' ? value : await this.repo.userIdByEmail(email(value) || value.toLowerCase())
      ids = id ? [id] : []
    } else ids = (await this.repo.allUserIds()).sort()
    const users = (await Promise.all(ids.map((id) => this.repo.user(id)))).filter((u): u is StoredUser => !!u)
    const start = Math.max(1, startIndex || 1)
    const page = users.slice(start - 1, start - 1 + Math.min(MAX_COUNT, Math.max(0, count ?? 100)))
    return { schemas: [LIST_SCHEMA], totalResults: users.length, startIndex: start, itemsPerPage: page.length, Resources: page.map((u) => this.resource(u, base)) }
  }

  /** A new person: an account with no password anyone knows, in the configured project and role. */
  async create(input: ScimUserInput, base: string) {
    const address = addressOf(input)
    if (!address) throw new ScimError(400, 'userName (or a primary email) must be an email address', 'invalidValue')
    if (input.externalId && (await this.repo.userIdByExternalId(input.externalId))) throw new ScimError(409, `externalId ${input.externalId} is already provisioned`, 'uniqueness')
    const id = randomUUID()
    if (!(await this.repo.claimEmail(address, id))) throw new ScimError(409, `${address} already has an account`, 'uniqueness')
    const created_at = new Date().toISOString()
    const name = displayOf(input) || address.split('@')[0]!
    await this.repo.createUser({ id, email: address, name, created_at, verified_at: created_at }, await hashPassword(randomBytes(32).toString('base64url')))
    if (input.externalId) await this.repo.setExternalId(id, input.externalId)
    const scim = this.config.scim!
    const target = scim.project ?? this.config.sso?.project
    const project = target ? await this.repo.project(target) : null
    if (project) await this.repo.joinProject(project, id, target === scim.project ? scim.role : (this.config.sso?.role ?? scim.role))
    else await this.auth.createProject(id, `${name}'s project`)
    if ('active' in input && !bool(input.active)) await this.repo.setDisabled(id, created_at)
    log.info({ user: id }, 'account provisioned by SCIM')
    return this.get(id, base)
  }

  /** PUT: the attributes given replace what the account has. */
  async replace(id: string, input: ScimUserInput, base: string) {
    const u = await this.find(id)
    await this.apply(u, {
      userName: addressOf(input) || undefined,
      displayName: displayOf(input) || undefined,
      ...('externalId' in input ? { externalId: input.externalId ?? null } : {}),
      ...('active' in input ? { active: bool(input.active) } : {}),
    })
    return this.get(id, base)
  }

  /** PATCH: add/replace/remove operations, with or without a path, as Okta and Entra send them. */
  async patch(id: string, ops: { op?: string; path?: string; value?: unknown }[], base: string) {
    const u = await this.find(id)
    const change: { userName?: string; displayName?: string; externalId?: string | null; active?: boolean } = {}
    const given: Record<string, string> = {}
    const set = (path: string, value: unknown, remove: boolean) => {
      const p = path.toLowerCase()
      if (p === 'active') change.active = remove ? true : bool(value)
      else if (p === 'username' || p === 'emails' || p.startsWith('emails[') || p === 'emails.value') {
        const v = Array.isArray(value) ? (value[0] as { value?: unknown })?.value : value
        if (!remove && email(v)) change.userName = email(v)
      } else if (p === 'displayname' || p === 'name.formatted') change.displayName = remove ? undefined : String(value ?? '').slice(0, 100)
      else if (p === 'name.givenname' || p === 'name.familyname') given[p] = String(value ?? '')
      else if (p === 'name' && value && typeof value === 'object') {
        const n = value as ScimUserInput['name']
        change.displayName = displayOf({ name: n }) || change.displayName
      } else if (p === 'externalid') change.externalId = remove ? null : String(value ?? '') || null
      // Anything else (title, phone numbers, enterprise attributes...) Opklar does not keep: accepted and ignored.
    }
    for (const op of ops) {
      const kind = (op.op ?? '').toLowerCase()
      if (!['add', 'replace', 'remove'].includes(kind)) throw new ScimError(400, `unknown op ${op.op}`, 'invalidSyntax')
      if (op.path) set(op.path, op.value, kind === 'remove')
      else if (op.value && typeof op.value === 'object') for (const [k, v] of Object.entries(op.value)) set(k, v, kind === 'remove')
    }
    if (given['name.givenname'] !== undefined || given['name.familyname'] !== undefined) {
      const [first, ...last] = (u.name ?? '').split(' ')
      change.displayName = [given['name.givenname'] ?? first, given['name.familyname'] ?? last.join(' ')].filter(Boolean).join(' ').slice(0, 100)
    }
    await this.apply(u, change)
    return this.get(id, base)
  }

  private async apply(u: StoredUser, c: { userName?: string; displayName?: string; externalId?: string | null; active?: boolean }) {
    const owner = await this.repo.owner()
    if (c.active === false && u.id === owner) throw new ScimError(400, "the server's owner cannot be deactivated through SCIM: they are the way in when the provider is down", 'mutability')
    if (c.userName && c.userName !== u.email && !(await this.repo.changeEmail(u.id, u.email, c.userName))) throw new ScimError(409, `${c.userName} already has an account`, 'uniqueness')
    if (c.displayName && c.displayName !== u.name) await this.repo.setName(u.id, c.displayName)
    if (c.externalId !== undefined && c.externalId !== (u.external_id ?? null)) {
      if (c.externalId && (await this.repo.userIdByExternalId(c.externalId))) throw new ScimError(409, `externalId ${c.externalId} is already provisioned`, 'uniqueness')
      await this.repo.setExternalId(u.id, c.externalId, u.external_id)
    }
    if (c.active === false && !u.disabled_at) {
      // Deactivated: no new sign-in, and every open session ends now.
      await this.repo.setDisabled(u.id, new Date().toISOString())
      await this.repo.deleteSessions(u.id)
      log.info({ user: u.id }, 'account deactivated by SCIM')
    }
    if (c.active === true && u.disabled_at) await this.repo.setDisabled(u.id, null)
  }

  /** Removes the account, its sessions and memberships. The owner stays. */
  async remove(id: string) {
    const u = await this.find(id)
    if (u.id === (await this.repo.owner())) throw new ScimError(400, "the server's owner cannot be removed through SCIM", 'mutability')
    await this.groups.forgetUser(u.id)
    await this.repo.deleteUser(u)
    log.info({ user: id }, 'account removed by SCIM')
  }

  // ---------- groups ----------

  private async findGroup(id: string) {
    const g = await this.groups.group(id)
    if (!g) throw new ScimError(404, `no group ${id}`)
    return g
  }

  async groupResource(g: StoredGroup, base: string, withMembers = true) {
    const ids = withMembers ? await this.groups.members(g.id) : []
    const users = await Promise.all(ids.map((id) => this.repo.user(id)))
    return {
      schemas: [GROUP_SCHEMA],
      id: g.id,
      displayName: g.displayName,
      ...(g.externalId ? { externalId: g.externalId } : {}),
      ...(withMembers ? { members: users.flatMap((u) => (u ? [{ value: u.id, display: u.email, $ref: `${base}/Users/${u.id}` }] : [])) } : {}),
      meta: { resourceType: 'Group', created: g.created_at, location: `${base}/Groups/${g.id}` },
    }
  }

  async getGroup(id: string, base: string, withMembers = true) {
    return this.groupResource(await this.findGroup(id), base, withMembers)
  }

  async listGroups(filter: string | undefined, startIndex: number, count: number, base: string, withMembers = true) {
    let all = await Promise.all((await this.groups.groupIds()).map((id) => this.groups.group(id)))
    if (filter?.trim()) {
      const m = /^\s*(displayName|externalId|id)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(filter)
      if (!m) throw new ScimError(400, 'only "eq" filters on displayName, externalId or id are supported', 'invalidFilter')
      const [attr, value] = [m[1]!.toLowerCase(), m[2]!.replace(/\\(.)/g, '$1')]
      all = all.filter((g) => g && (attr === 'id' ? g.id === value : attr === 'externalid' ? g.externalId === value : g.displayName.toLowerCase() === value.toLowerCase()))
    }
    const groups = all.filter((g): g is StoredGroup => !!g)
    const start = Math.max(1, startIndex || 1)
    const page = groups.slice(start - 1, start - 1 + Math.min(MAX_COUNT, Math.max(0, count ?? 100)))
    return { schemas: [LIST_SCHEMA], totalResults: groups.length, startIndex: start, itemsPerPage: page.length, Resources: await Promise.all(page.map((g) => this.groupResource(g, base, withMembers))) }
  }

  /** Only accounts that exist join a group: an unknown id is left out, as the provider will send it again. */
  private async knownUsers(values: unknown) {
    const ids = (Array.isArray(values) ? values : []).map((v) => (v && typeof v === 'object' ? String((v as { value?: unknown }).value ?? '') : '')).filter(Boolean)
    const found = await Promise.all(ids.map((id) => this.repo.user(id)))
    return ids.filter((_, i) => found[i])
  }

  private async nameFree(displayName: string, except?: string) {
    const taken = (await this.listGroups(`displayName eq "${displayName.replace(/"/g, '\\"')}"`, 1, 1, '', false)).Resources.find((g) => g.id !== except)
    if (taken) throw new ScimError(409, `a group named ${displayName} exists`, 'uniqueness')
  }

  async createGroup(input: { displayName?: string; externalId?: string; members?: unknown }, base: string) {
    const displayName = input.displayName?.trim().slice(0, 256)
    if (!displayName) throw new ScimError(400, 'displayName is required', 'invalidValue')
    await this.nameFree(displayName)
    const g: StoredGroup = { id: randomUUID(), displayName, ...(input.externalId ? { externalId: String(input.externalId) } : {}), created_at: new Date().toISOString() }
    await this.groups.saveGroup(g)
    const members = await this.knownUsers(input.members)
    await this.groups.addMembers(g.id, members)
    await this.sync(members)
    return this.groupResource(g, base)
  }

  async replaceGroup(id: string, input: { displayName?: string; externalId?: string; members?: unknown }, base: string) {
    const g = await this.findGroup(id)
    const before = await this.groups.members(id)
    const displayName = input.displayName?.trim().slice(0, 256) || g.displayName
    if (displayName !== g.displayName) await this.nameFree(displayName, id)
    await this.groups.saveGroup({ ...g, displayName, externalId: input.externalId ?? g.externalId })
    if ('members' in input) {
      const after = await this.knownUsers(input.members)
      await this.groups.removeMembers(id, before.filter((u) => !after.includes(u)))
      await this.groups.addMembers(id, after.filter((u) => !before.includes(u)))
      await this.sync([...new Set([...before, ...after])])
    } else if (displayName !== g.displayName) await this.sync(before)
    return this.groupResource(await this.findGroup(id), base)
  }

  /** Okta and Entra: members added and removed, by path or by value; displayName replaced. */
  async patchGroup(id: string, ops: { op?: string; path?: string; value?: unknown }[], base: string) {
    const g = await this.findGroup(id)
    const before = await this.groups.members(id)
    let displayName = g.displayName
    let externalId = g.externalId
    const touched = new Set<string>()
    for (const op of ops) {
      const kind = (op.op ?? '').toLowerCase()
      if (!['add', 'replace', 'remove'].includes(kind)) throw new ScimError(400, `unknown op ${op.op}`, 'invalidSyntax')
      const path = (op.path ?? '').trim()
      const one = /^members\[value eq "([^"]+)"\]$/i.exec(path)
      if (one) {
        if (kind === 'remove') {
          await this.groups.removeMembers(id, [one[1]!])
          touched.add(one[1]!)
        }
        continue
      }
      if (path.toLowerCase() === 'members') {
        const users = await this.knownUsers(op.value)
        if (kind === 'replace') {
          const now = await this.groups.members(id)
          await this.groups.removeMembers(id, now.filter((u) => !users.includes(u)))
          for (const u of now) touched.add(u)
        }
        if (kind === 'remove') {
          // Entra sends the members to remove as a value; with none, all go.
          const gone = op.value === undefined ? await this.groups.members(id) : (Array.isArray(op.value) ? op.value : []).map((v) => String((v as { value?: unknown })?.value ?? ''))
          await this.groups.removeMembers(id, gone)
          for (const u of gone) touched.add(u)
        } else await this.groups.addMembers(id, users)
        for (const u of users) touched.add(u)
        continue
      }
      const fields: Record<string, unknown> = path ? { [path]: op.value } : op.value && typeof op.value === 'object' ? (op.value as Record<string, unknown>) : {}
      for (const [k, v] of Object.entries(fields)) {
        if (k.toLowerCase() === 'displayname' && typeof v === 'string' && v.trim()) displayName = v.trim().slice(0, 256)
        else if (k.toLowerCase() === 'externalid') externalId = kind === 'remove' ? undefined : String(v ?? '') || undefined
        else if (k.toLowerCase() === 'members' && kind !== 'remove') {
          const users = await this.knownUsers(v)
          await this.groups.addMembers(id, users)
          for (const u of users) touched.add(u)
        }
      }
    }
    if (displayName !== g.displayName) {
      await this.nameFree(displayName, id)
      for (const u of before) touched.add(u)
    }
    await this.groups.saveGroup({ ...g, displayName, externalId })
    await this.sync([...touched])
    return this.groupResource(await this.findGroup(id), base)
  }

  async removeGroup(id: string) {
    await this.findGroup(id)
    const members = await this.groups.members(id)
    await this.groups.deleteGroup(id)
    await this.sync(members)
  }

  /**
   * Each person's project roles, from their groups: in a mapped project, the strongest role any of their groups
   * grants. Group sync adds people to projects and takes them out again; a membership an admin gave by hand
   * follows the groups' role but is never taken away by them. The owner is never removed.
   */
  async sync(userIds: string[]) {
    const map = await this.mappings()
    const projects = [...new Set(Object.values(map).flatMap((grants) => grants.map((g) => g.project)))]
    if (!projects.length) return
    const owner = await this.repo.owner()
    // Each mapped project's roles, read once: a grant of a role the project no longer has grants nothing.
    const roles = new Map(await Promise.all(projects.map(async (p) => [p, new Map((await this.auth.roleDefs(p)).map((r) => [r.id, r]))] as const)))
    const valid = (g: Grant) => {
      const ok = roles.get(g.project)?.has(g.role)
      if (!ok) log.warn({ project: g.project, role: g.role }, 'a group mapping names a role the project does not have')
      return ok
    }
    // The stronger of two roles: admin, then whichever allows more, then by id so the choice never flips.
    const stronger = (p: string, a: string | undefined, b: string) => {
      if (!a) return b
      const [ra, rb] = [roles.get(p)!.get(a)!, roles.get(p)!.get(b)!]
      const score = (r: typeof ra) => (r.id === 'admin' ? Number.POSITIVE_INFINITY : r.scopes.length)
      return score(rb) > score(ra) || (score(rb) === score(ra) && b < a) ? b : a
    }
    for (const uid of new Set(userIds)) {
      if (!(await this.repo.user(uid))) continue
      const names = (await Promise.all((await this.groups.groupsOf(uid)).map((g) => this.groups.group(g)))).flatMap((g) => (g ? [g.displayName.toLowerCase()] : []))
      const want = new Map<string, string>()
      for (const n of names) for (const grant of map[n] ?? []) if (valid(grant)) want.set(grant.project, stronger(grant.project, want.get(grant.project), grant.role))
      for (const p of projects) {
        const role = want.get(p)
        const member = await this.repo.isMember(p, uid)
        const managed = await this.groups.isManaged(p, uid)
        if (role && !member) {
          const project = await this.repo.project(p)
          if (!project) {
            log.warn({ project: p }, 'SCIM_GROUPS names a project that does not exist')
            continue
          }
          await this.repo.joinProject(project, uid, role)
          await this.groups.setManaged(p, uid, true)
        } else if (role && (await this.repo.role(p, uid)) !== role) await this.repo.setRole(p, uid, role)
        else if (!role && member && managed && uid !== owner) {
          await this.repo.leaveProject(p, uid)
          await this.groups.setManaged(p, uid, false)
        }
      }
    }
  }

  // ---------- mappings: from SCIM_GROUPS, and from the console (which wins for the same group) ----------

  /** The mappings in force: the server's SCIM_GROUPS, with those saved from the console in their place. */
  async mappings(): Promise<Record<string, Grant[]>> {
    return { ...(this.config.scim?.groups ?? {}), ...(await this.groups.mappings()) }
  }

  private async owner(userId: string | undefined) {
    if (!userId || userId !== (await this.repo.owner())) throw fail(403, "only this server's owner (its first account) can change provisioning")
  }

  /** What Settings shows: whether SCIM is on, the groups pushed and what each grants, and the mappings. */
  async view(userId: string | undefined) {
    const owner = await this.repo.owner()
    const [saved, effective, ids] = await Promise.all([this.groups.mappings(), this.mappings(), this.groups.groupIds()])
    const settings = this.config.scim?.groups ?? {}
    const groups = await Promise.all(
      ids.map(async (id) => {
        const g = (await this.groups.group(id))!
        const key = g?.displayName.toLowerCase() ?? ''
        return { id, name: g?.displayName ?? id, members: (await this.groups.members(id)).length, grants: effective[key] ?? [], from: key in saved ? 'console' : key in settings ? 'settings' : null }
      }),
    )
    // Projects to choose from: the owner's, and any a mapping names.
    const named = [...new Set(Object.values(effective).flatMap((gs) => gs.map((g) => g.project)))]
    const mine = userId ? await this.repo.projectsOf(userId) : []
    const others = await Promise.all(named.filter((p) => !mine.some((m) => m.id === p)).map((p) => this.repo.project(p)))
    return {
      enabled: this.enabled,
      can_edit: !!userId && userId === owner,
      groups: groups.filter((g) => g.name),
      mappings: saved,
      settings_mappings: settings,
      // Each with its roles, built-in and its own, to choose from.
      projects: await Promise.all(
        [...mine, ...others.filter((p): p is NonNullable<typeof p> => !!p)].map(async (p) => ({ id: p.id, name: p.name, roles: (await this.auth.roleDefs(p.id)).map((r) => ({ id: r.id, name: r.name })) })),
      ),
    }
  }

  /** Saves the console's mappings and applies them to everyone in a group at once. */
  async saveMappings(userId: string | undefined, mappings: Record<string, Grant[]>) {
    await this.owner(userId)
    const clean: Record<string, Grant[]> = {}
    for (const [name, grants] of Object.entries(mappings)) {
      const key = name.trim().toLowerCase()
      if (!key) continue
      for (const g of grants) {
        if (!(await this.repo.project(g.project))) throw fail(400, `mappings: no project ${g.project}`)
        if (!(await this.auth.roleDefs(g.project)).some((r) => r.id === g.role)) throw fail(400, `mappings: project ${g.project} has no role ${g.role}`)
      }
      clean[key] = grants
    }
    await this.groups.saveMappings(clean)
    const everyone = (await Promise.all((await this.groups.groupIds()).map((id) => this.groups.members(id)))).flat()
    await this.sync(everyone)
    return this.view(userId)
  }
}
