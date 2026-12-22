// SCIM 2.0 provisioning (RFC 7643/7644), Users only: the identity provider creates accounts, keeps names and
// addresses current, deactivates people (no sign-in, sessions ended) and removes them. Groups are not served.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { Service } from '../../../shared/di.ts'
import { log } from '../../../shared/runtime.ts'
import { AccountRepository, type StoredUser } from '../auth/repository.ts'
import { AUTH_CONFIG, type AuthConfig } from '../auth/schema.ts'
import { AuthService, hashPassword } from '../auth/service.ts'

export const USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User'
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

@Service(AccountRepository, AUTH_CONFIG, AuthService)
export class ScimService {
  private readonly repo: AccountRepository
  private readonly config: AuthConfig
  private readonly auth: AuthService

  constructor(repo: AccountRepository, config: AuthConfig, auth: AuthService) {
    this.repo = repo
    this.config = config
    this.auth = auth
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
      // Anything else (title, phone numbers, enterprise attributes...) Oriel does not keep: accepted and ignored.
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
    await this.repo.deleteUser(u)
    log.info({ user: id }, 'account removed by SCIM')
  }
}
