import { Service } from '../../../shared/di.ts'
import { TOPICS } from '../../../shared/event.ts'
import { meter } from '../../../shared/runtime.ts'
import { type ExportTraceRequest, type SpanRow, toSpanRows } from '../../../shared/span.ts'
import { INGEST_CONFIG, type IngestConfig } from '../../lib/config.ts'
import type { Transport } from '../../lib/gatekeeper.ts'
import { SignalPublisher } from '../../lib/signals.ts'

const spansTotal = meter.createCounter('oriel.ingest.spans', { description: 'Spans received, by outcome' })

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
    await this.signals.publish<SpanRow>(project, rows, { topic: TOPICS.spans, limit: this.config.limits.spans, unit: 'spans', key: (r) => r.trace_id })
    spansTotal.add(rows.length, { transport, result: 'accepted' })
    spansTotal.add(rejected.length, { transport, result: 'rejected' })
    // OTLP's way of saying "some of this was dropped": exporters log it and do not retry.
    return rejected.length ? { partialSuccess: { rejectedSpans: String(rejected.length), errorMessage: rejected[0] } } : {}
  }
}
