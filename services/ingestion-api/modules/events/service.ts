import { context, propagation, SpanStatusCode, trace } from '@opentelemetry/api'
import { z } from 'zod'
import { Service } from '../../../shared/di.ts'
import { type ClientEvent, eventSchema, issues, TOPICS } from '../../../shared/event.ts'
import { meter } from '../../../shared/runtime.ts'
import { INGEST_CONFIG, type IngestConfig } from '../../lib/config.ts'
import { IngestError } from '../../lib/errors.ts'
import { EventLog } from '../../lib/event-log.ts'
import type { Transport } from '../../lib/gatekeeper.ts'
import { RateLimiter } from '../../lib/rate-limiter.ts'
import { DedupeRepository } from './repository.ts'

export type IngestResult = {
  batch_id: string
  accepted: number
  duplicates: number
  rejected: { index: number; event_id?: string; errors: string[] }[]
}

export const MAX_BATCH = 1000
const envelope = z.strictObject({
  batch_id: z.uuid(),
  sent_at: z.iso.datetime({ offset: true }),
  events: z.array(z.unknown()).min(1).max(MAX_BATCH),
})
const eventsTotal = meter.createCounter('opklar.ingest.events', { description: 'Events received, by outcome' })
const tracer = trace.getTracer('opklar')

/** Product events: validated, rate-limited, deduplicated, then written to Kafka before they are acknowledged. */
@Service(RateLimiter, DedupeRepository, EventLog, INGEST_CONFIG)
export class EventIngestService {
  private readonly limiter: RateLimiter
  private readonly dedupe: DedupeRepository
  private readonly log: EventLog
  private readonly config: IngestConfig

  constructor(limiter: RateLimiter, dedupe: DedupeRepository, log: EventLog, config: IngestConfig) {
    if (!(config.limits.events >= MAX_BATCH)) throw new Error(`RATE_LIMIT_EVENTS_PER_SEC must be a number >= ${MAX_BATCH}`)
    this.limiter = limiter
    this.dedupe = dedupe
    this.log = log
    this.config = config
  }

  /** One batch, in its own span. Counted by `transport`. */
  ingest(project: string, body: unknown, transport: Transport): Promise<IngestResult> {
    return tracer.startActiveSpan('ingest_batch', { attributes: { 'opklar.project': project } }, async (span) => {
      try {
        const r = await this.batch(project, body)
        span.setAttribute('opklar.accepted', r.accepted)
        eventsTotal.add(r.accepted, { transport, result: 'accepted' })
        eventsTotal.add(r.duplicates, { transport, result: 'duplicate' })
        eventsTotal.add(r.rejected.length, { transport, result: 'rejected' })
        return r
      } catch (err) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(err) })
        throw err
      } finally {
        span.end()
      }
    })
  }

  private async batch(project: string, body: unknown): Promise<IngestResult> {
    const batch = envelope.safeParse(body)
    if (!batch.success) throw new IngestError(400, issues(batch.error).join('; '))
    const { batch_id, events } = batch.data
    const limit = this.config.limits.events
    if (!(await this.limiter.allow(project, events.length, limit))) throw new IngestError(429, `rate limit of ${limit} events/s exceeded`)

    // Each event on its own: a bad one is reported by index and the rest are kept.
    const result: IngestResult = { batch_id, accepted: 0, duplicates: 0, rejected: [] }
    const unique = new Map<string, ClientEvent>()
    events.forEach((raw, index) => {
      const parsed = eventSchema.safeParse(raw)
      const wrongProject = parsed.success && (parsed.data.project_id ?? project) !== project
      if (!parsed.success || wrongProject) {
        const event_id = (raw as { event_id?: unknown } | null)?.event_id
        result.rejected.push({
          index,
          ...(typeof event_id === 'string' && { event_id }),
          errors: parsed.success ? ['project_id: does not match the API key'] : issues(parsed.error),
        })
        return
      }
      const key = `seen:${project}:${parsed.data.event_id}`
      if (unique.has(key)) result.duplicates++
      else unique.set(key, parsed.data)
    })
    if (unique.size === 0) return result

    const keys = [...unique.keys()]
    const seen = await this.dedupe.seen(keys)
    keys.forEach((key, i) => {
      if (!seen[i]) return
      unique.delete(key)
      result.duplicates++
    })
    if (unique.size === 0) return result

    const headers: Record<string, string> = {}
    propagation.inject(context.active(), headers)
    const received_at = new Date().toISOString()
    await this.log.send(
      TOPICS.raw,
      [...unique.values()].map((e) => ({
        // Same person or device -> same partition, so their events stay in order. Others just spread out.
        key: `${project}:${e.anonymous_id ?? e.user_id ?? e.event_id}`,
        value: JSON.stringify({ ...e, project_id: project, received_at }),
        headers,
      })),
    )
    // Marked only after the broker acked: marking first would turn a failed produce plus a client retry
    // into silent data loss.
    void this.dedupe.mark(unique.keys(), this.config.dedupeTtlSeconds)
    result.accepted = unique.size
    return result
  }
}
