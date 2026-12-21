import { Service } from '../../../shared/di.ts'
import { issues, TOPICS } from '../../../shared/event.ts'
import { type ReplayRow, replaySchema } from '../../../shared/replay.ts'
import { SignalProcessor, schemaError } from '../../lib/processor.ts'
import { DeadLetterRepository, MessageQueue, TelemetryRepository } from '../../lib/repositories.ts'

/** Session replay chunks, stored as they came. */
@Service(MessageQueue, DeadLetterRepository, TelemetryRepository)
export class ReplayProcessor extends SignalProcessor<ReplayRow, ReplayRow> {
  protected readonly signal = 'replay'
  protected readonly retryTopic = TOPICS.replayRetry
  private readonly tables: TelemetryRepository

  constructor(queue: MessageQueue, deadLetters: DeadLetterRepository, tables: TelemetryRepository) {
    super(queue, deadLetters)
    this.tables = tables
  }

  protected parse(payload: unknown) {
    const parsed = replaySchema.safeParse(payload)
    if (!parsed.success) throw schemaError(issues(parsed.error).join('; '))
    return parsed.data
  }

  protected async insert(rows: ReplayRow[]) {
    await this.tables.insert('replay_chunks', rows)
  }
}
