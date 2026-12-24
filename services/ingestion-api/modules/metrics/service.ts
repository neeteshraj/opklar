import { Service } from '../../../shared/di.ts'
import { TOPICS } from '../../../shared/event.ts'
import { type ExportMetricsRequest, type MetricRow, metricSchema, toMetricRows } from '../../../shared/metric.ts'
import { meter } from '../../../shared/runtime.ts'
import { INGEST_CONFIG, type IngestConfig } from '../../lib/config.ts'
import type { Transport } from '../../lib/gatekeeper.ts'
import { partialSuccess, SignalPublisher } from '../../lib/signals.ts'

const pointsTotal = meter.createCounter('opklar.ingest.metric_points', { description: 'Metric data points received' })

/** OTLP metrics in, one Kafka message per data point, keyed by series so a series stays in order. */
@Service(SignalPublisher, INGEST_CONFIG)
export class MetricIngestService {
  private readonly signals: SignalPublisher
  private readonly config: IngestConfig

  constructor(signals: SignalPublisher, config: IngestConfig) {
    this.signals = signals
    this.config = config
  }

  async ingest(project: string, request: unknown, transport: Transport) {
    const rows = toMetricRows(project, request as ExportMetricsRequest)
    const refused = await this.signals.publish<MetricRow>(project, rows, { topic: TOPICS.metrics, limit: this.config.limits.points, unit: 'points', key: (r) => r.series, schema: metricSchema, what: (r) => `metric "${r.metric}"` })
    pointsTotal.add(rows.length, { transport })
    return partialSuccess('rejectedDataPoints', refused)
  }
}
