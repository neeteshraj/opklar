// SCIM groups in Redis: scim:group:{id} (hash: id, displayName, externalId, created_at), scim:group:{id}:members
// (set of user ids), scim:groups (set of group ids), scim:user:{id}:groups (set of group ids), and
// scim:managed:{project} (users whose membership of the project group sync added, and so may take away).
import type { Redis } from 'ioredis'
import { Repository } from '../../../shared/di.ts'
import { REDIS } from '../../../shared/tokens.ts'

/** role: a built-in role or one the project made (its id). */
export type Grant = { project: string; role: string }
export type StoredGroup = { id: string; displayName: string; externalId?: string; created_at: string }

@Repository(REDIS)
export class ScimRepository {
  private readonly redis: Redis

  constructor(redis: Redis) {
    this.redis = redis
  }

  async group(id: string): Promise<StoredGroup | null> {
    const g = await this.redis.hgetall(`scim:group:${id}`)
    return g.id ? (g as unknown as StoredGroup) : null
  }
  async groupIds() {
    return (await this.redis.smembers('scim:groups')).sort()
  }
  async saveGroup(g: StoredGroup) {
    const m = this.redis.multi().hset(`scim:group:${g.id}`, { id: g.id, displayName: g.displayName, created_at: g.created_at }).sadd('scim:groups', g.id)
    if (g.externalId) m.hset(`scim:group:${g.id}`, 'externalId', g.externalId)
    else m.hdel(`scim:group:${g.id}`, 'externalId')
    await m.exec()
  }
  async deleteGroup(id: string) {
    const members = await this.members(id)
    const m = this.redis.multi().del(`scim:group:${id}`, `scim:group:${id}:members`).srem('scim:groups', id)
    for (const u of members) m.srem(`scim:user:${u}:groups`, id)
    await m.exec()
  }
  members(id: string) {
    return this.redis.smembers(`scim:group:${id}:members`)
  }
  async addMembers(id: string, users: string[]) {
    if (!users.length) return
    const m = this.redis.multi().sadd(`scim:group:${id}:members`, ...users)
    for (const u of users) m.sadd(`scim:user:${u}:groups`, id)
    await m.exec()
  }
  async removeMembers(id: string, users: string[]) {
    if (!users.length) return
    const m = this.redis.multi().srem(`scim:group:${id}:members`, ...users)
    for (const u of users) m.srem(`scim:user:${u}:groups`, id)
    await m.exec()
  }
  groupsOf(userId: string) {
    return this.redis.smembers(`scim:user:${userId}:groups`)
  }
  /** A removed user leaves every group. */
  async forgetUser(userId: string) {
    const groups = await this.groupsOf(userId)
    const m = this.redis.multi().del(`scim:user:${userId}:groups`)
    for (const g of groups) m.srem(`scim:group:${g}:members`, userId)
    await m.exec()
  }
  /** Group mappings set from the console (scim:mappings, JSON): group name (lower case) -> grants. */
  async mappings(): Promise<Record<string, Grant[]>> {
    const raw = await this.redis.get('scim:mappings')
    return raw ? JSON.parse(raw) : {}
  }
  saveMappings(m: Record<string, Grant[]>) {
    return this.redis.set('scim:mappings', JSON.stringify(m))
  }

  isManaged(project: string, userId: string) {
    return this.redis.sismember(`scim:managed:${project}`, userId).then((n) => n === 1)
  }
  setManaged(project: string, userId: string, on: boolean) {
    return on ? this.redis.sadd(`scim:managed:${project}`, userId) : this.redis.srem(`scim:managed:${project}`, userId)
  }
}
