import { TOPICS } from '../../../shared/event.ts'
import { BaseController } from '../../../shared/layers.ts'
import { Consumer, Subscribe } from '../../lib/consumer.ts'
import type { Incoming } from '../../lib/processor.ts'
import { SpanProcessor } from './service.ts'

@Consumer(SpanProcessor)
export class SpanConsumer extends BaseController<SpanProcessor> {
  @Subscribe(TOPICS.spans, 'oriel-worker-spans')
  @Subscribe(TOPICS.spansRetry, 'oriel-worker-spans-retry')
  flush(messages: Incoming[]) {
    return this.service.process(messages)
  }
}
