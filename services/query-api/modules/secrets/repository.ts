// A project's secrets in Redis: project:{id}:secrets (hash: name -> JSON of the sealed value, when and by whom).
// Under the project's keys, so they go with it.
import type { Redis } from 'ioredis'
import { Repository } from '../../../shared/di.ts'
import { REDIS } from '../../../shared/tokens.ts'
import type { Sealed } from '../../lib/seal.ts'

export type StoredSecret = Sealed & { updated_at: string; updated_by: string }

@Repository(REDIS)
export class SecretRepository {
  private readonly redis: Redis

  constructor(redis: Redis) {
    this.redis = redis
  }

  async all(project: string): Promise<Record<string, StoredSecret>> {
    const raw = await this.redis.hgetall(`project:${project}:secrets`)
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, JSON.parse(v) as StoredSecret]))
  }
  save(project: string, name: string, s: StoredSecret) {
    return this.redis.hset(`project:${project}:secrets`, name, JSON.stringify(s))
  }
  async remove(project: string, name: string) {
    return (await this.redis.hdel(`project:${project}:secrets`, name)) === 1
  }
  count(project: string) {
    return this.redis.hlen(`project:${project}:secrets`)
  }
}
