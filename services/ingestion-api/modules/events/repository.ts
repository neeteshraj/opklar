import type { Redis } from 'ioredis'
import { Repository } from '../../../shared/di.ts'
import { REDIS } from '../../../shared/tokens.ts'
import { failOpen } from '../../lib/rate-limiter.ts'

/** Event ids seen recently, so a client retrying a batch that was already stored does not store it twice. */
@Repository(REDIS)
export class DedupeRepository {
  private readonly redis: Redis

  constructor(redis: Redis) {
    this.redis = redis
  }

  /** For each key, whether it was seen. When Redis fails, none were: ClickHouse still deduplicates. */
  async seen(keys: string[]): Promise<boolean[]> {
    const values = await failOpen(this.redis.mget(keys), [] as (string | null)[])
    return keys.map((_, i) => !!values[i])
  }

  /** Remembers keys for `ttl` seconds. Not awaited by callers: a failure only costs a later duplicate. */
  mark(keys: Iterable<string>, ttl: number) {
    const pipeline = this.redis.pipeline()
    for (const key of keys) pipeline.set(key, 1, 'EX', ttl)
    return failOpen(pipeline.exec(), null)
  }
}
