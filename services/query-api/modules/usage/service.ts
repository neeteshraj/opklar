import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { retention } from '../../lib/retention.ts'
import { UsageRepository } from './repository.ts'

@Service(UsageRepository)
export class UsageService extends BaseService<UsageRepository> {
  /** Per day for the last `days` days (today included), every day listed even when nothing arrived. */
  async usage(project: string, days: number) {
    const r = await this.repo.daily(project, days)
    const today = new Date()
    const all = Array.from({ length: days }, (_, i) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - (days - 1 - i))).toISOString().slice(0, 10))
    const at = (rows: { day: string; n: number }[]) => new Map(rows.map((x) => [x.day, Number(x.n)]))
    const [spans, logs, points, events] = [at(r.spans), at(r.logs), at(r.points), at(r.events)]
    const kept = retention()
    return {
      /** Days; null: until deleted. */
      retention_days: { spans: kept.traces, logs: kept.logs, metric_points: kept.metrics, events: kept.events },
      days: all.map((day) => ({ day, spans: spans.get(day) ?? 0, logs: logs.get(day) ?? 0, metric_points: points.get(day) ?? 0, events: events.get(day) ?? 0 })),
      services: {
        spans: r.spanServices.map((s) => ({ service: s.service, count: Number(s.n) })),
        logs: r.logServices.map((s) => ({ service: s.service, count: Number(s.n) })),
      },
    }
  }
}
