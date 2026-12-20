import { Service } from '../../shared/di.ts'
import { IngestError } from './errors.ts'
import { EventLog } from './event-log.ts'
import { RateLimiter } from './rate-limiter.ts'

export type SignalOptions<T> = { topic: string; limit: number; unit: string; key: (row: T) => string }

/** Rate-limited hand-off of telemetry rows (spans, logs, metric points) to Kafka, one message per row. */
@Service(RateLimiter, EventLog)
export class SignalPublisher {
  private readonly limiter: RateLimiter
  private readonly log: EventLog

  constructor(limiter: RateLimiter, log: EventLog) {
    this.limiter = limiter
    this.log = log
  }

  async publish<T>(project: string, rows: T[], o: SignalOptions<T>) {
    if (rows.length === 0) return
    if (!(await this.limiter.allow(`${o.unit}:${project}`, rows.length, o.limit))) throw new IngestError(429, `rate limit of ${o.limit} ${o.unit}/s exceeded`)
    await this.log.send(o.topic, rows.map((r) => ({ key: `${project}:${o.key(r)}`, value: JSON.stringify(r) })))
  }
}
