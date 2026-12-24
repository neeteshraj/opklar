import { TOPICS } from '../../../shared/event.ts'
import { BaseController } from '../../../shared/layers.ts'
import { Consumer, Subscribe } from '../../lib/consumer.ts'
import type { Incoming } from '../../lib/processor.ts'
import { EventProcessor } from './service.ts'

@Consumer(EventProcessor)
export class EventConsumer extends BaseController<EventProcessor> {
  @Subscribe(TOPICS.raw, 'worker')
  @Subscribe(TOPICS.retry, 'worker-retry')
  flush(messages: Incoming[]) {
    return this.service.process(messages)
  }
}
