import { Service } from '../../../shared/di.ts'
import { issues, TOPICS } from '../../../shared/event.ts'
import { exceptionsFromLogs } from '../../../shared/exception.ts'
import { type LogRow, logSchema } from '../../../shared/log.ts'
import { SignalProcessor, schemaError } from '../../lib/processor.ts'
import { DeadLetterRepository, MessageQueue, TelemetryRepository } from '../../lib/repositories.ts'

/** Log records, and the exceptions logged outside any span. */
@Service(MessageQueue, DeadLetterRepository, TelemetryRepository)
export class LogProcessor extends SignalProcessor<LogRow, LogRow> {
  protected readonly signal = 'logs'
  protected readonly retryTopic = TOPICS.logsRetry
  private readonly tables: TelemetryRepository

  constructor(queue: MessageQueue, deadLetters: DeadLetterRepository, tables: TelemetryRepository) {
    super(queue, deadLetters)
    this.tables = tables
  }

  protected parse(payload: unknown) {
    const parsed = logSchema.safeParse(payload)
    if (!parsed.success) throw schemaError(issues(parsed.error).join('; '))
    return parsed.data
  }

  // Logs that carry an exception outside any span also go to the exceptions table, written alongside.
  protected async insert(rows: LogRow[]) {
    await Promise.all([this.tables.insert('logs', rows), this.tables.insert('exceptions', exceptionsFromLogs(rows))])
  }
}
