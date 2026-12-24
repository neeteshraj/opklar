import type { z } from 'zod'
import { Service } from '../../shared/di.ts'
import { issues } from '../../shared/event.ts'
import { IngestError } from './errors.ts'
import { EventLog } from './event-log.ts'
import { RateLimiter } from './rate-limiter.ts'

/** `schema`: what the worker holds a row to. `what`: a row's name, for the reason it was refused. */
export type SignalOptions<T> = { topic: string; limit: number; unit: string; key: (row: T) => string; schema: z.ZodType; what: (row: T) => string }

/** OTLP's way of saying that some of a request was refused: exporters log it and do not retry. */
export const partialSuccess = (count: 'rejectedSpans' | 'rejectedLogRecords' | 'rejectedDataPoints', refused: string[]) =>
  refused.length ? { partialSuccess: { [count]: String(refused.length), errorMessage: refused[0] } } : {}
/** OTLP's way of warning: nothing was refused, but there is something to say. */
export const warning = (count: 'rejectedLogRecords' | 'rejectedProfiles', errorMessage: string | undefined) => (errorMessage ? { partialSuccess: { [count]: '0', errorMessage } } : {})

/** Rate-limited hand-off of telemetry rows (spans, logs, metric points) to Kafka, one message per row. */
@Service(RateLimiter, EventLog)
export class SignalPublisher {
  private readonly limiter: RateLimiter
  private readonly log: EventLog

  constructor(limiter: RateLimiter, log: EventLog) {
    this.limiter = limiter
    this.log = log
  }

  /** Answers why rows were refused: those the worker could never store, which would end as dead letters nobody told the sender about. */
  async publish<T>(project: string, rows: T[], o: SignalOptions<T>): Promise<string[]> {
    if (rows.length === 0) return []
    if (!(await this.limiter.allow(`${o.unit}:${project}`, rows.length, o.limit))) throw new IngestError(429, `rate limit of ${o.limit} ${o.unit}/s exceeded`)
    const refused: string[] = []
    const good = rows.filter((r) => {
      const { error } = o.schema.safeParse(r)
      if (error) refused.push(`${o.what(r)}: ${issues(error)[0]}`)
      return !error
    })
    if (good.length) await this.log.send(o.topic, good.map((r) => ({ key: `${project}:${o.key(r)}`, value: JSON.stringify(r) })))
    return refused
  }
}
