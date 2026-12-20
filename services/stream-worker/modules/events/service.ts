import { Service } from '../../../shared/di.ts'
import { issues, type StoredEvent, storedEventSchema, TOPICS } from '../../../shared/event.ts'
import { SignalProcessor, schemaError } from '../../lib/processor.ts'
import { DeadLetterRepository, MessageQueue, TelemetryRepository } from '../../lib/repositories.ts'
import type { Attribution } from './attribution.ts'
import { AttributionRepository } from './repository.ts'

type EventRow = Omit<StoredEvent, 'properties'> & { properties: string; attributions: Attribution[] }

/** Product events: credited to the experiments their people are in, then stored. */
@Service(MessageQueue, DeadLetterRepository, TelemetryRepository, AttributionRepository)
export class EventProcessor extends SignalProcessor<StoredEvent, EventRow> {
  protected readonly signal = 'events'
  protected readonly retryTopic = TOPICS.retry
  private readonly tables: TelemetryRepository
  private readonly attributions: AttributionRepository

  constructor(queue: MessageQueue, deadLetters: DeadLetterRepository, tables: TelemetryRepository, attributions: AttributionRepository) {
    super(queue, deadLetters)
    this.tables = tables
    this.attributions = attributions
  }

  protected parse(payload: unknown) {
    const parsed = storedEventSchema.safeParse(payload)
    if (!parsed.success) throw schemaError(issues(parsed.error).join('; '))
    return parsed.data
  }

  // A Redis failure rejects here and blocks the partition instead of using the retry topic: letting
  // conversions overtake their exposures would lose the attribution for good.
  protected override async prepare(events: StoredEvent[]) {
    const attributions = await this.attributions.attribute(events)
    return events.map((event, i) => ({ ...event, properties: JSON.stringify(event.properties ?? {}), attributions: attributions[i]! }))
  }

  protected insert(rows: EventRow[]) {
    return this.tables.insert('raw_events', rows)
  }
}
