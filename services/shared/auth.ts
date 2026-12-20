import { createHash } from 'node:crypto'
import type { Redis } from 'ioredis'

// Short: a revoked key stops working within this long, even on services that saw it a moment ago.
const CACHE_MS = 10_000

/**
 * Resolves an API key to its project from the Redis hash `apikeys:<scope>` (sha256(key) -> project_id).
 * Throws only if Redis is down and the key was never seen; known keys keep working from cache.
 */
export function createAuthenticator(redis: Pick<Redis, 'hget'>, scope: 'ingest' | 'query') {
  // Only valid keys are cached, so guessing keys cannot grow this map.
  const cache = new Map<string, { project: string; expires: number }>()
  return async (apiKey: string | undefined): Promise<string | undefined> => {
    if (!apiKey) return undefined
    const digest = createHash('sha256').update(apiKey).digest('hex')
    const hit = cache.get(digest)
    if (hit && hit.expires > Date.now()) return hit.project
    try {
      const project = await redis.hget(`apikeys:${scope}`, digest)
      if (project) cache.set(digest, { project, expires: Date.now() + CACHE_MS })
      else cache.delete(digest)
      return project ?? undefined
    } catch (err) {
      if (hit) return hit.project
      throw err
    }
  }
}
