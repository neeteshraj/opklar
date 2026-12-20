import { TOPICS } from '../../../shared/event.ts'
import { BaseController } from '../../../shared/layers.ts'
import { Consumer, Subscribe } from '../../lib/consumer.ts'
import type { Incoming } from '../../lib/processor.ts'
import { MetricProcessor } from './service.ts'

@Consumer(MetricProcessor)
export class MetricConsumer extends BaseController<MetricProcessor> {
  @Subscribe(TOPICS.metrics, 'oriel-worker-metrics')
  @Subscribe(TOPICS.metricsRetry, 'oriel-worker-metrics-retry')
  flush(messages: Incoming[]) {
    return this.service.process(messages)
  }
}
