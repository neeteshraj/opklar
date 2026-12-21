import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { AnalysisRepository } from './repository.ts'
import { type DropoffQuery, type FunnelQuery, type RetentionQuery, UNITS } from './schema.ts'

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

  /** Why people stopped at one step: the errors and slow requests of those who left, beside those who went on. */
  async dropoff(project: string, q: DropoffQuery) {
    const [summary, exceptions, failing, slow] = await this.repo.dropoff(project, q)
    const n = (v: unknown) => Number(v) || 0
    const ms = (ns: unknown) => Math.round(n(ns) / 1e4) / 100
    const group = (wentOn: boolean) => {
      const r = summary.find((s) => !!n(s.went_on) === wentOn)
      const people = n(r?.people)
      const traced = n(r?.traced)
      return {
        people,
        // People whose services tagged their requests: the ones the figures below can speak for.
        traced,
        failed_share: traced ? n(r?.failed) / traced : null,
        exception_share: traced ? n(r?.excepted) / traced : null,
        p95_ms: traced ? ms(r?.p95) : null,
      }
    }
    return {
      step: q.step,
      from_step: q.steps[q.step - 1],
      to_step: q.steps[q.step],
      left: group(false),
      went_on: group(true),
      exceptions: exceptions.map((e) => ({ type: e.type, fingerprint: e.fingerprint, service: e.service, left: n(e.gone), went_on: n(e.kept) })),
      failing: failing.map((f) => ({ service: f.service, name: f.name, left: n(f.gone), went_on: n(f.kept) })),
      // Medians, not p95: a few slow requests among those who went on would hide what was typical for each.
      slow: slow.map((s) => ({ service: s.service, name: s.name, left_median_ms: ms(s.gone_p50), went_on_median_ms: ms(s.kept_p50) })).filter((s) => s.left_median_ms > s.went_on_median_ms * 1.2),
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
