import { BaseService } from '../../lib/core.ts'
import { Service } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { ExperimentRepository } from './repository.ts'
import { compare, sampleRatio } from './stats.ts'

export type ResultsQuery = { metric: string; control?: string; split?: Map<string, number> }

@Service(ExperimentRepository)
export class ExperimentService extends BaseService<ExperimentRepository> {
  list(project: string) {
    return this.repo.list(project)
  }

  /** Each variant against the control, and whether traffic split as intended (sample ratio mismatch). */
  async results(project: string, experiment: string, { metric, control: wanted, split }: ResultsQuery) {
    const arms = await this.repo.arms(project, experiment, metric)
    if (arms.length === 0) throw fail(404, 'no data for this experiment')
    // Defaults to the variant named "control", else the first variant alphabetically.
    const control = wanted ?? (arms.some((a) => a.variant === 'control') ? 'control' : arms[0]!.variant)
    const baseline = arms.find((a) => a.variant === control)
    if (!baseline) throw fail(400, `control: no data for variant "${control}"; seen: ${arms.map((a) => a.variant).join(', ')}`)

    const observed = new Map(arms.map((a) => [a.variant, a.visitors]))
    const weights = split ?? new Map(arms.map((a) => [a.variant, 1]))
    const unexpected = arms.map((a) => a.variant).filter((v) => !weights.has(v))
    if (unexpected.length) throw fail(400, `split: missing weight for ${unexpected.join(', ')}`)
    return {
      experiment_id: experiment,
      metric,
      control,
      variants: arms.map((a) => ({
        ...a,
        conversion_rate: a.conversions / a.visitors,
        vs_control: a === baseline ? null : compare(baseline, a),
      })),
      sample_ratio: sampleRatio(observed, weights),
    }
  }
}
