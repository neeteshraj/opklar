import { Service } from '../../../shared/di.ts'
import { issues, TOPICS } from '../../../shared/event.ts'
import { type MetricRow, metricSchema } from '../../../shared/metric.ts'
import { SignalProcessor, schemaError } from '../../lib/processor.ts'
import { DeadLetterRepository, MessageQueue, TelemetryRepository } from '../../lib/repositories.ts'

/** Metric data points. */
@Service(MessageQueue, DeadLetterRepository, TelemetryRepository)
export class MetricProcessor extends SignalProcessor<MetricRow, MetricRow> {
  protected readonly signal = 'metrics'
  protected readonly retryTopic = TOPICS.metricsRetry
  private readonly tables: TelemetryRepository

  constructor(queue: MessageQueue, deadLetters: DeadLetterRepository, tables: TelemetryRepository) {
    super(queue, deadLetters)
    this.tables = tables
  }

  protected parse(payload: unknown) {
    const parsed = metricSchema.safeParse(payload)
    if (!parsed.success) throw schemaError(issues(parsed.error).join('; '))
    return parsed.data
  }

  protected insert(rows: MetricRow[]) {
    return this.tables.insert('metric_points', rows)
  }
}
