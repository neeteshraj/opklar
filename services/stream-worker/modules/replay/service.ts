import { Service } from '../../../shared/di.ts'
import { issues, TOPICS } from '../../../shared/event.ts'
import { type ExceptionRow, exceptionsFromReplay } from '../../../shared/exception.ts'
import { type ReplayRow, replaySchema } from '../../../shared/replay.ts'
import { MapCache } from '../../../shared/symbolicate.ts'
import { SignalProcessor, schemaError } from '../../lib/processor.ts'
import { DeadLetterRepository, MessageQueue, SourceMapRepository, TelemetryRepository } from '../../lib/repositories.ts'

/** Session replay chunks, stored as they came, and the errors the page threw during them. */
@Service(MessageQueue, DeadLetterRepository, TelemetryRepository, SourceMapRepository)
export class ReplayProcessor extends SignalProcessor<ReplayRow, ReplayRow> {
  protected readonly signal = 'replay'
  protected readonly retryTopic = TOPICS.replayRetry
  private readonly tables: TelemetryRepository
  private readonly maps: MapCache

  constructor(queue: MessageQueue, deadLetters: DeadLetterRepository, tables: TelemetryRepository, sourceMaps: SourceMapRepository) {
    super(queue, deadLetters)
    this.tables = tables
    this.maps = new MapCache((project, release, files) => sourceMaps.maps(project, release, files))
  }

  protected parse(payload: unknown) {
    const parsed = replaySchema.safeParse(payload)
    if (!parsed.success) throw schemaError(issues(parsed.error).join('; '))
    return parsed.data
  }

  protected async insert(rows: ReplayRow[]) {
    const thrown: ExceptionRow[] = []
    // One recording at a time: they share the maps the first one loads.
    for (const row of rows) thrown.push(...(await exceptionsFromReplay(row, async (release, stack) => (await this.maps.resolve(row.project_id, release, stack)).frames)))
    await Promise.all([this.tables.insert('replay_chunks', rows), this.tables.insert('exceptions', thrown)])
  }
}
