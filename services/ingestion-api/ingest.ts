import { context, propagation, SpanStatusCode, trace } from '@opentelemetry/api'
import type { Redis } from 'ioredis'
import { z } from 'zod'
import { eventSchema, issues, TOPICS, type ClientEvent } from '../shared/event.ts'

export type IngestResult = {
  batch_id: string
  accepted: number
  duplicates: number
  rejected: { index: number; event_id?: string; errors: string[] }[]
}

export class IngestError extends Error {
  status: 400 | 401 | 429 | 503
  constructor(status: IngestError['status'], message: string, cause?: unknown) {
    super(message, { cause })
    this.status = status
  }
}

type Message = { key: string; value: string; headers: Record<string, string> }
type Deps = {
  redis: Pick<Redis, 'eval' | 'mget' | 'pipeline'>
  produce: (topic: string, messages: Message[]) => Promise<unknown>
  /** Events per second, per project. Must be at least MAX_BATCH. */
  rateLimit: number
  dedupeTtlSeconds: number
  onRedisError: (err: unknown) => void
}

export const MAX_BATCH = 1000
const envelope = z.strictObject({
  batch_id: z.uuid(),
  sent_at: z.iso.datetime({ offset: true }),
  events: z.array(z.unknown()).min(1).max(MAX_BATCH),
})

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

export function createIngestor({ redis, produce, rateLimit, dedupeTtlSeconds, onRedisError }: Deps) {
  // Redis only protects and optimises. If it is down we keep ingesting; ClickHouse still deduplicates.
  async function failOpen<T>(op: Promise<T>, fallback: T): Promise<T> {
    try {
      return await op
    } catch (err) {
      onRedisError(err)
      return fallback
    }
  }

  async function ingest(projectId: string, body: unknown): Promise<IngestResult> {
    const batch = envelope.safeParse(body)
    if (!batch.success) throw new IngestError(400, issues(batch.error).join('; '))
    const { batch_id, events } = batch.data

    const allowed = await failOpen(redis.eval(RATE_LIMIT, 1, `rl:${projectId}`, events.length, rateLimit), 1)
    if (allowed === 0) throw new IngestError(429, `rate limit of ${rateLimit} events/s exceeded`)

    const result: IngestResult = { batch_id, accepted: 0, duplicates: 0, rejected: [] }
    const unique = new Map<string, ClientEvent>()
    events.forEach((raw, index) => {
      const parsed = eventSchema.safeParse(raw)
      const wrongProject = parsed.success && (parsed.data.project_id ?? projectId) !== projectId
      if (!parsed.success || wrongProject) {
        const event_id = (raw as { event_id?: unknown } | null)?.event_id
        result.rejected.push({
          index,
          ...(typeof event_id === 'string' && { event_id }),
          errors: parsed.success ? ['project_id: does not match the API key'] : issues(parsed.error),
        })
        return
      }
      const key = `seen:${projectId}:${parsed.data.event_id}`
      if (unique.has(key)) result.duplicates++
      else unique.set(key, parsed.data)
    })
    if (unique.size === 0) return result

    const keys = [...unique.keys()]
    const seen = await failOpen(redis.mget(keys), [])
    keys.forEach((key, i) => {
      if (seen[i]) {
        unique.delete(key)
        result.duplicates++
      }
    })
    if (unique.size === 0) return result

    const headers: Record<string, string> = {}
    propagation.inject(context.active(), headers)
    const received_at = new Date().toISOString()
    const messages = [...unique.values()].map((e) => ({
      // Same person or device -> same partition, so their events stay in order. Others just spread out.
      key: `${projectId}:${e.anonymous_id ?? e.user_id ?? e.event_id}`,
      value: JSON.stringify({ ...e, project_id: projectId, received_at }),
      headers,
    }))
    try {
      await produce(TOPICS.raw, messages)
    } catch (err) {
      throw new IngestError(503, 'event log unavailable, retry the batch', err)
    }

    // Marked only after the broker acked: marking first would turn a failed produce plus a
    // client retry into silent data loss.
    const mark = redis.pipeline()
    for (const key of unique.keys()) mark.set(key, 1, 'EX', dedupeTtlSeconds)
    void failOpen(mark.exec(), null)

    result.accepted = unique.size
    return result
  }

  const tracer = trace.getTracer('splitstream')
  return (projectId: string, body: unknown) =>
    tracer.startActiveSpan('ingest_batch', { attributes: { 'splitstream.project': projectId } }, async (span) => {
      try {
        const result = await ingest(projectId, body)
        span.setAttribute('splitstream.accepted', result.accepted)
        return result
      } catch (err) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(err) })
        throw err
      } finally {
        span.end()
      }
    })
}
