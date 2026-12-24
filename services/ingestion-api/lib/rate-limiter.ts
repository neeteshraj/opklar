import type { Redis } from 'ioredis'
import { Repository } from '../../shared/di.ts'
import { meter } from '../../shared/runtime.ts'
import { REDIS } from '../../shared/tokens.ts'

const redisErrors = meter.createCounter('opklar.ingest.redis_fail_open', {
  description: 'Redis failures ignored by ingestion (rate limiting and dedupe skipped)',
})
redisErrors.add(0)

/**
 * `op`'s result, or `fallback` when Redis fails. Redis only protects and optimises: when it fails,
 * ingestion goes on and ClickHouse still deduplicates. Each failure is counted.
 */
export async function failOpen<T>(op: Promise<T>, fallback: T): Promise<T> {
  try {
    return await op
  } catch {
    redisErrors.add(1)
    return fallback
  }
}

// Sliding-window counter: this window's count plus the still-overlapping share of the last one.
// O(1) per project, where an exact sliding log would store every event.
const RATE_LIMIT = `
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local cost, limit, win = tonumber(ARGV[1]), tonumber(ARGV[2]), 1000
local cur = math.floor(now / win)
local s = redis.call('HMGET', KEYS[1], 'w', 'c', 'p')
local w, c, p = tonumber(s[1]) or cur, tonumber(s[2]) or 0, tonumber(s[3]) or 0
if w ~= cur then p = (cur - w == 1) and c or 0; c = 0 end
if c + p * (1 - (now % win) / win) + cost > limit then return 0 end
redis.call('HSET', KEYS[1], 'w', cur, 'c', c + cost, 'p', p)
redis.call('PEXPIRE', KEYS[1], win * 2)
return 1`

/** Per-project rate limits, in Redis. A Redis failure lets the request through. */
@Repository(REDIS)
export class RateLimiter {
  private readonly redis: Redis

  constructor(redis: Redis) {
    this.redis = redis
  }

  /** Whether `cost` more fit within `limit` per second for `key`. */
  async allow(key: string, cost: number, limit: number) {
    return (await failOpen(this.redis.eval(RATE_LIMIT, 1, `rl:${key}`, cost, limit), 1)) !== 0
  }
}
