import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { AnalysisRepository } from './repository.ts'
import { type FunnelQuery, type RetentionQuery, UNITS } from './schema.ts'

@Service(AnalysisRepository)
export class AnalysisService extends BaseService<AnalysisRepository> {
  async funnel(project: string, q: FunnelQuery) {
    const levels = await this.repo.funnelLevels(project, q)
    // Reaching step k means reaching every step before it.
    const reached = q.steps.map((_, i) => levels.filter((l) => l.level >= i + 1).reduce((sum, l) => sum + Number(l.people), 0))
    return {
      window_seconds: q.window,
      from: new Date(q.from).toISOString(),
      to: new Date(q.to).toISOString(),
      steps: q.steps.map((event_name, i) => ({
        event_name,
        people: reached[i],
        conversion_from_previous: i === 0 ? 1 : reached[i - 1] ? reached[i]! / reached[i - 1]! : 0,
        conversion_from_start: reached[0] ? reached[i]! / reached[0] : 0,
      })),
    }
  }

  async retention(project: string, q: RetentionQuery, now = Date.now()) {
    const [sizes, returns] = await this.repo.retention(project, q)
    return {
      start_event: q.start_event,
      return_event: q.return_event ?? null,
      unit: q.unit,
      periods: q.periods,
      cohorts: sizes.map(({ cohort, people }) => ({
        cohort,
        people: Number(people),
        // null: that period has not started yet for this cohort.
        returned: Array.from({ length: q.periods }, (_, k) => {
          const start = new Date(`${cohort}T00:00:00Z`)
          UNITS[q.unit].add(start, k + 1)
          if (start.getTime() > now) return null
          return Number(returns.find((r) => r.cohort === cohort && r.period === k + 1)?.people ?? 0)
        }),
      })),
    }
  }
}
