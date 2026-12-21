import { TOPICS } from '../../../shared/event.ts'
import { BaseController } from '../../../shared/layers.ts'
import { Consumer, Subscribe } from '../../lib/consumer.ts'
import type { Incoming } from '../../lib/processor.ts'
import { ProfileProcessor } from './service.ts'

@Consumer(ProfileProcessor)
export class ProfileConsumer extends BaseController<ProfileProcessor> {
  @Subscribe(TOPICS.profiles, 'oriel-worker-profiles')
  @Subscribe(TOPICS.profilesRetry, 'oriel-worker-profiles-retry')
  flush(messages: Incoming[]) {
    return this.service.process(messages)
  }
}
