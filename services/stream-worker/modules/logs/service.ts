import { Service } from '../../../shared/di.ts'
import { issues, TOPICS } from '../../../shared/event.ts'
import { exceptionsFromLogs } from '../../../shared/exception.ts'
import { type LogRow, logSchema } from '../../../shared/log.ts'
import { type Pipeline, pipelineRunner } from '../../../shared/log-pipeline.ts'
import { log } from '../../../shared/logger.ts'
import { SignalProcessor, schemaError } from '../../lib/processor.ts'
import { DeadLetterRepository, MessageQueue, PipelineRepository, TelemetryRepository } from '../../lib/repositories.ts'

/** How long the worker uses its copy of the pipelines before reading them again. */
const PIPELINES_TTL_MS = 30_000

/** Log records, reshaped by their project's pipelines, and the exceptions logged outside any span. */
@Service(MessageQueue, DeadLetterRepository, TelemetryRepository, PipelineRepository)
export class LogProcessor extends SignalProcessor<LogRow, LogRow> {
  protected readonly signal = 'logs'
  protected readonly retryTopic = TOPICS.logsRetry
  private readonly tables: TelemetryRepository
  private readonly pipelineStore: PipelineRepository
  private pipelines = new Map<string, Pipeline[]>()
  private loadedAt = 0

  constructor(queue: MessageQueue, deadLetters: DeadLetterRepository, tables: TelemetryRepository, pipelines: PipelineRepository) {
    super(queue, deadLetters)
    this.tables = tables
    this.pipelineStore = pipelines
  }

  /** Reads the pipelines when the copy is stale. A failed read keeps the last copy: storing logs never waits on it. */
  private async current() {
    if (Date.now() - this.loadedAt < PIPELINES_TTL_MS) return this.pipelines
    this.loadedAt = Date.now()
    try {
      const next = new Map<string, Pipeline[]>()
      for (const { project_id, pipeline } of await this.pipelineStore.all()) next.set(project_id, [...(next.get(project_id) ?? []), pipeline])
      this.pipelines = next
    } catch (err) {
      log.warn({ err }, 'could not read log pipelines; using the last copy')
    }
    return this.pipelines
  }

  /** Each record through its project's pipelines, in place: the same order, null where a pipeline dropped it. */
  protected override async prepare(rows: LogRow[]) {
    const pipelines = await this.current()
    if (pipelines.size === 0) return rows
    const runners = new Map<string, (row: LogRow) => LogRow | null>()
    return rows.map((r) => {
      const list = pipelines.get(r.project_id)
      if (!list) return r
      let run = runners.get(r.project_id)
      if (!run) {
        run = pipelineRunner(list)
        runners.set(r.project_id, run)
      }
      // A pipeline that fails on a record must not hold up the partition: store the record as it came.
      try {
        return run(structuredClone(r))
      } catch (err) {
        log.warn({ err, project: r.project_id }, 'a log pipeline failed on a record; stored it unchanged')
        return r
      }
    })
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
