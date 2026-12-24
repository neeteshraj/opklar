import { Service } from '../../../shared/di.ts'
import { TOPICS } from '../../../shared/event.ts'
import { meter } from '../../../shared/runtime.ts'
import { type ExportTraceRequest, type SpanRow, spanSchema, toSpanRows } from '../../../shared/span.ts'
import { INGEST_CONFIG, type IngestConfig } from '../../lib/config.ts'
import type { Transport } from '../../lib/gatekeeper.ts'
import { partialSuccess, SignalPublisher } from '../../lib/signals.ts'

const spansTotal = meter.createCounter('opklar.ingest.spans', { description: 'Spans received, by outcome' })

/** OTLP traces in, one Kafka message per span out, keyed by trace id so a trace stays on one partition. */
@Service(SignalPublisher, INGEST_CONFIG)
export class SpanIngestService {
  private readonly signals: SignalPublisher
  private readonly config: IngestConfig

  constructor(signals: SignalPublisher, config: IngestConfig) {
    this.signals = signals
    this.config = config
  }

  async ingest(project: string, request: unknown, transport: Transport) {
    const { rows, rejected } = toSpanRows(project, request as ExportTraceRequest)
    const refused = await this.signals.publish<SpanRow>(project, rows, { topic: TOPICS.spans, limit: this.config.limits.spans, unit: 'spans', key: (r) => r.trace_id, schema: spanSchema, what: (r) => `span "${r.name}"` })
    spansTotal.add(rows.length - refused.length, { transport, result: 'accepted' })
    spansTotal.add(rejected.length + refused.length, { transport, result: 'rejected' })
    return partialSuccess('rejectedSpans', [...rejected, ...refused])
  }
}
