import { Service } from '../../../shared/di.ts'
import { issues, type StoredEvent, storedEventSchema, TOPICS } from '../../../shared/event.ts'
import { SignalProcessor, schemaError } from '../../lib/processor.ts'
import { DeadLetterRepository, MessageQueue, TelemetryRepository } from '../../lib/repositories.ts'

type EventRow = Omit<StoredEvent, 'properties'> & { properties: string }

/** Product events, stored as they came, with their properties as JSON. */
@Service(MessageQueue, DeadLetterRepository, TelemetryRepository)
export class EventProcessor extends SignalProcessor<StoredEvent, EventRow> {
  protected readonly signal = 'events'
  protected readonly retryTopic = TOPICS.retry
  private readonly tables: TelemetryRepository

  constructor(queue: MessageQueue, deadLetters: DeadLetterRepository, tables: TelemetryRepository) {
    super(queue, deadLetters)
    this.tables = tables
  }

  protected parse(payload: unknown) {
    const parsed = storedEventSchema.safeParse(payload)
    if (!parsed.success) throw schemaError(issues(parsed.error).join('; '))
    return parsed.data
  }

  protected override async prepare(events: StoredEvent[]) {
    return events.map((event) => ({ ...event, properties: JSON.stringify(event.properties ?? {}) }))
  }

  protected insert(rows: EventRow[]) {
    return this.tables.insert('raw_events', rows)
  }
}
