import { BaseService } from '../../lib/core.ts'
import { lines } from '../../lib/series.ts'
import { Service } from '../../../shared/di.ts'
import { LogRepository, PATTERN_SAMPLE } from './repository.ts'

const STEPS = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21_600, 43_200, 86_400]
const MAX_SERIES = 30
import type { Filters, ListQuery, SeriesQuery } from './schema.ts'

@Service(LogRepository)
export class LogService extends BaseService<LogRepository> {
  list(project: string, q: ListQuery) {
    return this.repo.list(project, q)
  }

  histogram(project: string, f: Filters) {
    return this.repo.histogram(project, f)
  }

  facets(project: string, f: Filters) {
    return this.repo.facets(project, f)
  }

  /** Lines grouped by what they say once ids and numbers are masked; each with its share of the sample. */
  async patterns(project: string, f: Filters) {
    const rows = await this.repo.patterns(project, f)
    const total = rows[0]?.total ?? 0
    return {
      sampled: total,
      truncated: total >= PATTERN_SAMPLE,
      patterns: rows.map(({ total: _, n, ...r }) => ({ ...r, count: n, share: total ? n / total : 0 })),
    }
  }

  /** A log panel: counts (or counts per second) over time, in the shape metric queries answer with. `zeros`: false for only what there was. */
  async series(project: string, q: SeriesQuery, zeros = true) {
    const step = q.step ?? STEPS.find((s) => (q.to - q.from) / 1000 / s <= 150) ?? 86_400
    const rows = await this.repo.series(project, q, step)
    return {
      source: 'logs',
      unit: q.measure === 'rate' ? '{log}/s' : '{log}',
      agg: q.measure,
      interval_seconds: step,
      ...lines(rows, (r) => (q.measure === 'rate' ? r.n / step : r.n), MAX_SERIES, q.group_by, zeros ? { window: q, step } : undefined),
    }
  }
}
