import { Service } from '../../lib/core.ts'
import type { EventStatsRepository } from './repository.ts'
import type { StatsQuery } from './schema.ts'

export class EventStatsService extends Service<EventStatsRepository> {
  async stats(project: string, q: StatsQuery) {
    return {
      event_name: q.event_name ?? null,
      measure: q.measure,
      from: new Date(q.from).toISOString(),
      to: new Date(q.to).toISOString(),
      rows: await this.repo.stats(project, q),
    }
  }
}
