// Accounts in Redis: users, sessions, projects, memberships and API keys. Redis is already the source of
// truth for API keys, runs with an append-only log, and gives atomic uniqueness (SET NX) and expiry.
// Keys: user:{id} (hash), email:{address} -> user id, session:{sha256(token)} (hash, with TTL),
// project:{id} (hash), user:{id}:projects / project:{id}:members (sets), apikeys:{scope} (sha256(key) ->
// project, read by every service), apikey:{sha256(key)} (hash: name, scope, project...), project:{id}:keys.
import type { Redis } from 'ioredis'
import { Repository } from '../../../shared/di.ts'
import { REDIS } from '../../../shared/tokens.ts'
import type { KeyInfo, Project, User } from './schema.ts'

export type Session = { user: string; created_at: string }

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
  async createUser(user: User, passwordHash: string) {
    await this.redis.hset(`user:${user.id}`, { ...user, password: passwordHash })
    await this.redis.incr('users:count')
  }
  async user(id: string): Promise<(User & { password: string }) | null> {
    const u = await this.redis.hgetall(`user:${id}`)
    return u.id ? (u as User & { password: string }) : null
  }
  setPassword(id: string, passwordHash: string) {
    return this.redis.hset(`user:${id}`, 'password', passwordHash)
  }
  async userCount() {
    return Number((await this.redis.get('users:count')) ?? 0)
  }

  // ---------- sessions ----------

  async createSession(digest: string, session: Session, ttlSeconds: number) {
    await this.redis.multi().hset(`session:${digest}`, session).expire(`session:${digest}`, ttlSeconds).sadd(`user:${session.user}:sessions`, digest).exec()
  }
  async session(digest: string): Promise<Session | null> {
    const s = await this.redis.hgetall(`session:${digest}`)
    return s.user ? (s as Session) : null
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
    await this.redis.multi().hset(`project:${project.id}`, project).sadd(`project:${project.id}:members`, ownerId).sadd(`user:${ownerId}:projects`, project.id).exec()
  }
  /** Adds a user to a project, creating the project if it does not exist yet. */
  async joinProject(project: Project, userId: string) {
    await this.redis.hsetnx(`project:${project.id}`, 'id', project.id)
    await this.redis.multi().hsetnx(`project:${project.id}`, 'name', project.name).hsetnx(`project:${project.id}`, 'created_at', project.created_at).hsetnx(`project:${project.id}`, 'kind', project.kind ?? '').sadd(`project:${project.id}:members`, userId).sadd(`user:${userId}:projects`, project.id).exec()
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
