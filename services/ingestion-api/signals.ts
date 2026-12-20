import type { Redis } from 'ioredis'
import { IngestError, RATE_LIMIT } from './ingest.ts'

type Deps = {
  redis: Pick<Redis, 'eval'>
  produce: (topic: string, messages: { key: string; value: string }[]) => Promise<unknown>
  onRedisError: (err: unknown) => void
}

/**
 * Rate-limited, per-project hand-off of telemetry rows to Kafka. Each signal (spans, logs) gets its own
 * limit and topic. Redis failures fail open, as for events.
 */
export function createSignalProducer({ redis, produce, onRedisError }: Deps) {
  return async function send<T>(projectId: string, rows: T[], o: { topic: string; limit: number; unit: string; key: (row: T) => string }) {
    if (rows.length === 0) return
    let allowed = 1
    try {
      allowed = Number(await redis.eval(RATE_LIMIT, 1, `rl:${o.unit}:${projectId}`, rows.length, o.limit))
    } catch (err) {
      onRedisError(err)
    }
    if (allowed === 0) throw new IngestError(429, `rate limit of ${o.limit} ${o.unit}/s exceeded`)
    try {
      await produce(o.topic, rows.map((r) => ({ key: `${projectId}:${o.key(r)}`, value: JSON.stringify(r) })))
    } catch (err) {
      throw new IngestError(503, 'event log unavailable, retry the request', err)
    }
  }
}
