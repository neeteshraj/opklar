import { Service } from '../../../shared/di.ts'
import { issues, TOPICS } from '../../../shared/event.ts'
import { exceptionsFromSpans } from '../../../shared/exception.ts'
import { type SpanRow, spanSchema } from '../../../shared/span.ts'
import { SignalProcessor, schemaError } from '../../lib/processor.ts'
import { DeadLetterRepository, MessageQueue, TelemetryRepository } from '../../lib/repositories.ts'

/** Spans, and the exceptions recorded on them. */
@Service(MessageQueue, DeadLetterRepository, TelemetryRepository)
export class SpanProcessor extends SignalProcessor<SpanRow, SpanRow> {
  protected readonly signal = 'spans'
  protected readonly retryTopic = TOPICS.spansRetry
  private readonly tables: TelemetryRepository

  constructor(queue: MessageQueue, deadLetters: DeadLetterRepository, tables: TelemetryRepository) {
    super(queue, deadLetters)
    this.tables = tables
  }

  protected parse(payload: unknown) {
    const parsed = spanSchema.safeParse(payload)
    if (!parsed.success) throw schemaError(issues(parsed.error).join('; '))
    return parsed.data
  }

  // The exceptions on these spans go to their own table, written alongside: a failure of either retries
  // both, and the copies collapse.
  protected async insert(rows: SpanRow[]) {
    await Promise.all([this.tables.insert('spans', rows), this.tables.insert('exceptions', exceptionsFromSpans(rows))])
  }
}
