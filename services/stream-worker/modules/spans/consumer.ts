import { TOPICS } from '../../../shared/event.ts'
import { BaseController } from '../../../shared/layers.ts'
import { Consumer, Subscribe } from '../../lib/consumer.ts'
import type { Incoming } from '../../lib/processor.ts'
import { SpanProcessor } from './service.ts'

@Consumer(SpanProcessor)
export class SpanConsumer extends BaseController<SpanProcessor> {
  @Subscribe(TOPICS.spans, 'worker-spans')
  @Subscribe(TOPICS.spansRetry, 'worker-spans-retry')
  flush(messages: Incoming[]) {
    return this.service.process(messages)
  }
}
