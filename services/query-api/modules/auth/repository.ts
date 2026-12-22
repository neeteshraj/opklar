// Accounts in Redis: users, sessions, projects, memberships and API keys. Redis is already the source of
// truth for API keys, runs with an append-only log, and gives atomic uniqueness (SET NX) and expiry.
// Keys: user:{id} (hash), user:{id}:preferences (JSON), email:{address} -> user id, session:{sha256(token)} (hash, with TTL),
// project:{id} (hash), user:{id}:projects / project:{id}:members (sets), apikeys:{scope} (sha256(key) ->
// project, read by every service), apikey:{sha256(key)} (hash: name, scope, project...), project:{id}:keys,
// invite:{sha256(token)} (hash, with TTL), project:{id}:invites (set of digests), reset:/verify:{sha256(token)},
// project:{id}:roles (user id -> role id; absent: admin, as every member was before roles),
// project:{id}:roledefs (role id -> JSON role: custom ones, and changes to the built-in viewer and editor).
import type { CacheProvider } from '@node-saml/node-saml'
import type { Redis } from 'ioredis'
import { Repository } from '../../../shared/di.ts'
import { REDIS } from '../../../shared/tokens.ts'
import type { Invite, KeyInfo, Project, Role, RoleDef, User } from './schema.ts'

/** A signed-in browser: whose, since when, what it is, and when it was last used. */
/** A user as kept: never returned as it is (see AuthService.public). */
/** disabled_at: deactivated (by SCIM): no sign-in, no session. external_id: the identity provider's id for the person. */
export type StoredUser = User & { password: string; verified_at?: string; totp?: string; totp_step?: string; totp_since?: string; totp_pending?: string; disabled_at?: string; external_id?: string }
/** sso: '1' when signed in through the identity provider; mfa: '1' when that counts as two-factor. */
export type Session = { user: string; created_at: string; user_agent?: string; last_seen?: string; sso?: string; mfa?: string }

@Repository(REDIS)
export class AccountRepository {
  private readonly redis: Redis

  constructor(redis: Redis) {
    this.redis = redis
  }

  // ---------- users ----------

  /** Claims an email address for a new user id. False when the address is taken. */
  async claimEmail(email: string, userId: string) {
    return (await this.redis.set(`email:${email}`, userId, 'NX')) === 'OK'
  }
  releaseEmail(email: string) {
    return this.redis.del(`email:${email}`)
  }
  userIdByEmail(email: string) {
    return this.redis.get(`email:${email}`)
  }
  async createUser(user: User & { verified_at?: string }, passwordHash: string) {
    await this.redis.hset(`user:${user.id}`, { ...user, password: passwordHash })
    // The first account owns the server: it alone sets server-wide things such as retention.
    if ((await this.redis.incr('users:count')) === 1) await this.redis.set('server:owner', user.id, 'NX')
  }
  async user(id: string): Promise<StoredUser | null> {
    const u = await this.redis.hgetall(`user:${id}`)
    return u.id ? (u as unknown as StoredUser) : null
  }
  setVerified(id: string) {
    return this.redis.hset(`user:${id}`, 'verified_at', new Date().toISOString())
  }
  setPassword(id: string, passwordHash: string) {
    return this.redis.hset(`user:${id}`, 'password', passwordHash)
  }
  /** Kept apart from the user hash, so nothing that returns preferences can return the password with them. */
  async preferences(id: string): Promise<Record<string, unknown>> {
    const raw = await this.redis.get(`user:${id}:preferences`)
    return raw ? JSON.parse(raw) : {}
  }
  setPreferences(id: string, preferences: Record<string, unknown>) {
    return this.redis.set(`user:${id}:preferences`, JSON.stringify(preferences))
  }
  // ---------- provisioning (SCIM): the identity provider's id, deactivation, renames and removal ----------

  async setDisabled(id: string, at: string | null) {
    if (at) await this.redis.hset(`user:${id}`, 'disabled_at', at)
    else await this.redis.hdel(`user:${id}`, 'disabled_at')
  }
  setName(id: string, name: string) {
    return this.redis.hset(`user:${id}`, 'name', name)
  }
  /** Links the provider's id to the user (scim:external:{id} -> user id), replacing an earlier one. */
  async setExternalId(id: string, externalId: string | null, previous?: string) {
    const m = this.redis.multi()
    if (previous) m.del(`scim:external:${previous}`)
    if (externalId) m.set(`scim:external:${externalId}`, id).hset(`user:${id}`, 'external_id', externalId)
    else m.hdel(`user:${id}`, 'external_id')
    await m.exec()
  }
  userIdByExternalId(externalId: string) {
    return this.redis.get(`scim:external:${externalId}`)
  }
  /** Moves a user to a new address: false when it is taken. */
  async changeEmail(id: string, from: string, to: string) {
    if (!(await this.claimEmail(to, id))) return false
    await this.redis.multi().hset(`user:${id}`, 'email', to).del(`email:${from}`).exec()
    return true
  }
  /**
   * Every user id, by address.
   * ponytail: a SCAN over email:* keys per listing; keep a sorted set of users if servers grow to many thousands.
   */
  async allUserIds() {
    const ids: string[] = []
    let cursor = '0'
    do {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', 'email:*', 'COUNT', 1000)
      cursor = next
      if (keys.length) ids.push(...((await this.redis.mget(...keys)).filter(Boolean) as string[]))
    } while (cursor !== '0')
    return [...new Set(ids)]
  }
  /** Removes a user and everything that is only theirs: sessions, memberships, address, settings. */
  async deleteUser(user: StoredUser) {
    const [projects, sessions] = await Promise.all([this.redis.smembers(`user:${user.id}:projects`), this.redis.smembers(`user:${user.id}:sessions`)])
    for (const p of projects) await this.leaveProject(p, user.id)
    const m = this.redis.multi().del(`user:${user.id}`, `user:${user.id}:projects`, `user:${user.id}:sessions`, `user:${user.id}:preferences`, `user:${user.id}:recovery`, `user:${user.id}:avatar`).decr('users:count')
    if (sessions.length) m.del(...sessions.map((d) => `session:${d}`))
    if (user.external_id) m.del(`scim:external:${user.external_id}`)
    // Only if the address still points at this user.
    if ((await this.redis.get(`email:${user.email}`)) === user.id) m.del(`email:${user.email}`)
    await m.exec()
  }

  async userCount() {
    return Number((await this.redis.get('users:count')) ?? 0)
  }

  // ---------- profile: name, title and picture ----------

  setProfile(id: string, name: string, title: string) {
    return this.redis.hset(`user:${id}`, { name, title })
  }
  /** The picture apart from the user, so reading an account never carries it. */
  async setAvatar(id: string, image: string | null) {
    if (image === null) {
      await this.redis.multi().del(`user:${id}:avatar`).hdel(`user:${id}`, 'avatar').exec()
      return null
    }
    const version = Date.now().toString(36)
    await this.redis.multi().set(`user:${id}:avatar`, image).hset(`user:${id}`, 'avatar', version).exec()
    return version
  }
  avatar(id: string) {
    return this.redis.get(`user:${id}:avatar`)
  }

  // ---------- sessions ----------

  /** The server's owner: its first account. */
  owner() {
    return this.redis.get('server:owner')
  }
  async project(id: string): Promise<Project | null> {
    const p = await this.redis.hgetall(`project:${id}`)
    return p.id ? (p as unknown as Project) : null
  }

  async createSession(digest: string, session: Session, ttlSeconds: number) {
    await this.redis.multi().hset(`session:${digest}`, session).expire(`session:${digest}`, ttlSeconds).sadd(`user:${session.user}:sessions`, digest).exec()
  }
  async session(digest: string): Promise<Session | null> {
    const s = await this.redis.hgetall(`session:${digest}`)
    return s.user ? (s as Session) : null
  }
  /** Every live session of a user; ones that have expired are tidied away. */
  async sessions(userId: string): Promise<(Session & { digest: string })[]> {
    const digests = await this.redis.smembers(`user:${userId}:sessions`)
    const all = await Promise.all(digests.map(async (digest) => ({ digest, ...(await this.redis.hgetall(`session:${digest}`)) }) as Session & { digest: string }))
    const gone = all.filter((s) => !s.user).map((s) => s.digest)
    if (gone.length) await this.redis.srem(`user:${userId}:sessions`, ...gone)
    return all.filter((s) => s.user)
  }
  touchSession(digest: string, at: string) {
    return this.redis.hset(`session:${digest}`, 'last_seen', at)
  }
  async deleteSession(digest: string, userId: string) {
    await this.redis.multi().del(`session:${digest}`).srem(`user:${userId}:sessions`, digest).exec()
  }
  /** Ends every session of a user, except `keep` (the one changing the password). */
  async deleteSessions(userId: string, keep?: string) {
    const all = (await this.redis.smembers(`user:${userId}:sessions`)).filter((d) => d !== keep)
    if (all.length) await this.redis.multi().del(...all.map((d) => `session:${d}`)).srem(`user:${userId}:sessions`, ...all).exec()
  }

  // ---------- projects ----------

  async createProject(project: Project, ownerId: string) {
    await this.redis.multi().hset(`project:${project.id}`, project).sadd(`project:${project.id}:members`, ownerId).sadd(`user:${ownerId}:projects`, project.id).hset(`project:${project.id}:roles`, ownerId, 'admin').exec()
  }
  /** Adds a user to a project, creating the project if it does not exist yet. */
  async joinProject(project: Project, userId: string, role: Role) {
    await this.redis.hsetnx(`project:${project.id}`, 'id', project.id)
    await this.redis.multi().hsetnx(`project:${project.id}`, 'name', project.name).hsetnx(`project:${project.id}`, 'created_at', project.created_at).hsetnx(`project:${project.id}`, 'kind', project.kind ?? '').sadd(`project:${project.id}:members`, userId).sadd(`user:${userId}:projects`, project.id).hset(`project:${project.id}:roles`, userId, role).exec()
  }
  async role(projectId: string, userId: string): Promise<Role> {
    return ((await this.redis.hget(`project:${projectId}:roles`, userId)) as Role | null) ?? 'admin'
  }
  async roles(projectId: string): Promise<Record<string, Role>> {
    return (await this.redis.hgetall(`project:${projectId}:roles`)) as Record<string, Role>
  }
  setRole(projectId: string, userId: string, role: Role) {
    return this.redis.hset(`project:${projectId}:roles`, userId, role)
  }
  async roleDefs(projectId: string): Promise<Record<string, RoleDef>> {
    const all = await this.redis.hgetall(`project:${projectId}:roledefs`)
    return Object.fromEntries(Object.entries(all).map(([id, json]) => [id, JSON.parse(json) as RoleDef]))
  }
  saveRoleDef(projectId: string, def: RoleDef) {
    return this.redis.hset(`project:${projectId}:roledefs`, def.id, JSON.stringify(def))
  }
  deleteRoleDef(projectId: string, id: string) {
    return this.redis.hdel(`project:${projectId}:roledefs`, id)
  }

  async projectsOf(userId: string): Promise<Project[]> {
    const ids = await this.redis.smembers(`user:${userId}:projects`)
    const all = await Promise.all(ids.map((id) => this.redis.hgetall(`project:${id}`)))
    // Your own projects first, oldest first; the server's own telemetry last.
    return all
      .filter((p) => p.id)
      .map((p) => ({ ...p, kind: p.kind || undefined }) as Project)
      .sort((a, b) => Number(a.kind === 'self') - Number(b.kind === 'self') || a.created_at.localeCompare(b.created_at))
  }
  async projectKind(projectId: string) {
    return (await this.redis.hget(`project:${projectId}`, 'kind')) || undefined
  }
  async isMember(projectId: string, userId: string) {
    return (await this.redis.sismember(`project:${projectId}:members`, userId)) === 1
  }
  renameProject(id: string, name: string) {
    return this.redis.hset(`project:${id}`, 'name', name)
  }
  async members(projectId: string): Promise<User[]> {
    const ids = await this.redis.smembers(`project:${projectId}:members`)
    const users = await Promise.all(ids.map((id) => this.redis.hmget(`user:${id}`, 'id', 'email', 'name', 'created_at', 'title', 'avatar', 'disabled_at')))
    return users
      .filter(([id]) => id)
      .map(([id, email, name, created_at, title, avatar, disabled_at]) => ({ id: id!, email: email!, name: name!, created_at: created_at!, ...(title ? { title } : {}), ...(avatar ? { avatar } : {}), ...(disabled_at ? { deactivated: true } : {}) }))
  }
  async leaveProject(projectId: string, userId: string) {
    await this.redis.multi().srem(`project:${projectId}:members`, userId).srem(`user:${userId}:projects`, projectId).hdel(`project:${projectId}:roles`, userId).exec()
  }

  // ---------- emailed links: {kind}:{sha256(token)} -> user id, with TTL (reset:, verify:) ----------

  async createLink(kind: 'reset' | 'verify' | 'mfa' | 'sso', digest: string, userId: string, ttlSeconds: number) {
    await this.redis.set(`${kind}:${digest}`, userId, 'EX', ttlSeconds)
  }
  /** The user a link is for, using it up: a second use finds nothing. */
  takeLink(kind: 'reset' | 'verify' | 'mfa' | 'sso', digest: string) {
    return this.redis.getdel(`${kind}:${digest}`)
  }
  /** SAML: the ids of requests this server made (each answered once) and of assertions seen (each accepted once). */
  samlCache(ttlSeconds: number): CacheProvider {
    const k = (key: string) => `saml:${key}`
    return {
      saveAsync: async (key, value) => {
        await this.redis.set(k(key), value, 'EX', ttlSeconds)
        return { value, createdAt: Date.now() }
      },
      getAsync: (key) => this.redis.get(k(key)),
      removeAsync: async (key) => (key ? this.redis.getdel(k(key)) : null),
      consumeAsync: (key) => this.redis.getdel(k(key)),
      saveIfAbsentAsync: async (key, value, expiresAtMs) => (await this.redis.set(k(key), value, 'PXAT', Math.ceil(expiresAtMs), 'NX')) === 'OK',
    }
  }

  /** The user a link is for, leaving it in place (a wrong code may be retried). */
  peekLink(kind: 'mfa', digest: string) {
    return this.redis.get(`${kind}:${digest}`)
  }

  // ---------- two-factor sign-in: fields on the user hash, and a set of hashed recovery codes ----------

  /** The secret being set up, until a first code confirms it. */
  setPendingTotp(id: string, secret: string) {
    return this.redis.hset(`user:${id}`, 'totp_pending', secret)
  }
  async enableTotp(id: string, secret: string, step: number, recovery: string[]) {
    await this.redis
      .multi()
      .hset(`user:${id}`, { totp: secret, totp_step: String(step), totp_since: new Date().toISOString() })
      .hdel(`user:${id}`, 'totp_pending')
      .del(`user:${id}:recovery`)
      .sadd(`user:${id}:recovery`, ...recovery)
      .exec()
  }
  async disableTotp(id: string) {
    await this.redis.multi().hdel(`user:${id}`, 'totp', 'totp_step', 'totp_since', 'totp_pending').del(`user:${id}:recovery`).exec()
  }
  /** The last step used, so a code is good once. */
  setTotpStep(id: string, step: number) {
    return this.redis.hset(`user:${id}`, 'totp_step', String(step))
  }
  async replaceRecovery(id: string, digests: string[]) {
    await this.redis.multi().del(`user:${id}:recovery`).sadd(`user:${id}:recovery`, ...digests).exec()
  }
  /** Uses up a recovery code: true the first time only. */
  async takeRecovery(id: string, digest: string) {
    return (await this.redis.srem(`user:${id}:recovery`, digest)) === 1
  }
  recoveryLeft(id: string) {
    return this.redis.scard(`user:${id}:recovery`)
  }

  // ---------- invitations ----------

  async createInvite(digest: string, invite: Invite, ttlSeconds: number) {
    await this.redis.multi().hset(`invite:${digest}`, invite).expire(`invite:${digest}`, ttlSeconds).sadd(`project:${invite.project}:invites`, digest).exec()
  }
  async invite(digest: string): Promise<(Invite & { ttl: number }) | null> {
    const [invite, ttl] = await Promise.all([this.redis.hgetall(`invite:${digest}`), this.redis.ttl(`invite:${digest}`)])
    return invite.project ? { ...(invite as Invite), ttl } : null
  }
  /** Pending invitations; expired ones leave the list as it is read. */
  async invites(projectId: string): Promise<(Invite & { digest: string; ttl: number })[]> {
    const digests = await this.redis.smembers(`project:${projectId}:invites`)
    const all = await Promise.all(digests.map(async (digest) => ({ ...(await this.invite(digest)), digest })))
    const gone = all.filter((i) => !i.project).map((i) => i.digest)
    if (gone.length) await this.redis.srem(`project:${projectId}:invites`, ...gone)
    return all.filter((i): i is Invite & { digest: string; ttl: number } => !!i.project)
  }
  async deleteInvite(projectId: string, digest: string) {
    await this.redis.multi().del(`invite:${digest}`).srem(`project:${projectId}:invites`, digest).exec()
  }

  // ---------- API keys ----------

  async createKey(digest: string, info: KeyInfo & { project: string }) {
    await this.redis
      .multi()
      .hset(`apikeys:${info.scope}`, digest, info.project)
      .hset(`apikey:${digest}`, info)
      .sadd(`project:${info.project}:keys`, digest)
      .exec()
  }
  async keys(projectId: string): Promise<(KeyInfo & { digest: string })[]> {
    const digests = await this.redis.smembers(`project:${projectId}:keys`)
    const all = await Promise.all(digests.map(async (digest) => ({ ...(await this.redis.hgetall(`apikey:${digest}`)), digest })))
    return all.filter((k) => 'id' in k).map((k) => k as KeyInfo & { digest: string }).sort((a, b) => a.created_at.localeCompare(b.created_at))
  }
  async deleteKey(projectId: string, digest: string, scope: string) {
    await this.redis.multi().hdel(`apikeys:${scope}`, digest).del(`apikey:${digest}`).srem(`project:${projectId}:keys`, digest).exec()
  }

  // ---------- abuse limits ----------

  /** Counts an attempt in a fixed window; returns the count so far. */
  async hit(key: string, windowSeconds: number) {
    const [[, count]] = (await this.redis.multi().incr(`limit:${key}`).expire(`limit:${key}`, windowSeconds, 'NX').exec()) as [[unknown, number]]
    return count
  }
  async count(key: string) {
    return Number((await this.redis.get(`limit:${key}`)) ?? 0)
  }
  clear(key: string) {
    return this.redis.del(`limit:${key}`)
  }
}
