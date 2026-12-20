import type { Redis } from 'ioredis'
import { Repository } from '../../../shared/di.ts'
import type { StoredEvent } from '../../../shared/event.ts'
import { REDIS } from '../../../shared/tokens.ts'
import { type Attribution, attribute } from './attribution.ts'

/** Who is in which experiment, kept in Redis, so later events are credited to the variants people saw. */
@Repository(REDIS)
export class AttributionRepository {
  private readonly redis: Redis

  constructor(redis: Redis) {
    this.redis = redis
  }

  attribute(events: StoredEvent[]): Promise<Attribution[][]> {
    return attribute(this.redis, events)
  }
}
