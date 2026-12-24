import { Service } from '../../../shared/di.ts'
import { TOPICS } from '../../../shared/event.ts'
import { type ExportLogsRequest, type LogRow, logSchema, toLogRows } from '../../../shared/log.ts'
import { meter } from '../../../shared/runtime.ts'
import { INGEST_CONFIG, type IngestConfig } from '../../lib/config.ts'
import type { Transport } from '../../lib/gatekeeper.ts'
import { partialSuccess, SignalPublisher, warning } from '../../lib/signals.ts'
import { EventIngestService } from '../events/service.ts'
import { exportEvents, type ExportLogsRequest as EventLogsRequest } from './otlp.ts'

const logsTotal = meter.createCounter('opklar.ingest.logs', { description: 'Log records received' })

/** OTLP logs: every record is stored as a log; records with an event name also become product events. */
@Service(SignalPublisher, EventIngestService, INGEST_CONFIG)
export class LogIngestService {
  private readonly signals: SignalPublisher
  private readonly events: EventIngestService
  private readonly config: IngestConfig

  constructor(signals: SignalPublisher, events: EventIngestService, config: IngestConfig) {
    this.signals = signals
    this.events = events
    this.config = config
  }

  async ingest(project: string, request: unknown, transport: Transport) {
    const rows = toLogRows(project, request as ExportLogsRequest)
    // Keyed by trace, so a trace's logs stay together; a log outside any trace by its own id.
    const refused = await this.signals.publish<LogRow>(project, rows, { topic: TOPICS.logs, limit: this.config.limits.logs, unit: 'logs', key: (r) => r.trace_id || r.id, schema: logSchema, what: (r) => `log record of ${r.service}` })
    logsTotal.add(rows.length, { transport })
    const [notAnEvent] = await exportEvents(request as EventLogsRequest, (body) => this.events.ingest(project, body, transport))
    return refused.length ? partialSuccess('rejectedLogRecords', refused) : warning('rejectedLogRecords', notAnEvent && `stored as a log, but not as an event: ${notAnEvent}`)
  }
}
