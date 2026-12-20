import { TOPICS } from '../../../shared/event.ts'
import { BaseController } from '../../../shared/layers.ts'
import { Consumer, Subscribe } from '../../lib/consumer.ts'
import type { Incoming } from '../../lib/processor.ts'
import { LogProcessor } from './service.ts'

@Consumer(LogProcessor)
export class LogConsumer extends BaseController<LogProcessor> {
  @Subscribe(TOPICS.logs, 'oriel-worker-logs')
  @Subscribe(TOPICS.logsRetry, 'oriel-worker-logs-retry')
  flush(messages: Incoming[]) {
    return this.service.process(messages)
  }
}
