import { TOPICS } from '../../../shared/event.ts'
import { BaseController } from '../../../shared/layers.ts'
import { Consumer, Subscribe } from '../../lib/consumer.ts'
import type { Incoming } from '../../lib/processor.ts'
import { ReplayProcessor } from './service.ts'

// Chunks are up to half a megabyte each: twenty to an insert, not a thousand.
@Consumer(ReplayProcessor)
export class ReplayConsumer extends BaseController<ReplayProcessor> {
  @Subscribe(TOPICS.replay, 'oriel-worker-replay', { batchRows: 20 })
  @Subscribe(TOPICS.replayRetry, 'oriel-worker-replay-retry', { batchRows: 20 })
  flush(messages: Incoming[]) {
    return this.service.process(messages)
  }
}
