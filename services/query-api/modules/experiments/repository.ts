// Experiments (optional module): visitors and conversions per variant, from the hourly rollups.
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'

@Repository(DB)
export class ExperimentRepository extends BaseRepository {
  list(project: string) {
    return this.rows(
      `SELECT experiment_id, toUInt32(uniqExactMerge(subjects)) AS visitors,
              formatDateTime(min(hour), '%FT%TZ', 'UTC') AS first_seen, formatDateTime(max(hour), '%FT%TZ', 'UTC') AS last_seen
       FROM experiment_conversion_rollups WHERE project_id = {project:String}
       GROUP BY experiment_id ORDER BY max(hour) DESC LIMIT 1000`,
      { project },
    )
  }

  arms(project: string, experiment: string, metric: string) {
    return this.rows<{ variant: string; visitors: number; conversions: number }>(
      `SELECT variant,
              toUInt32(uniqExactMerge(subjects)) AS visitors,
              toUInt32(uniqExactMergeIf(subjects, event_name = {metric:String})) AS conversions
       FROM experiment_conversion_rollups
       WHERE project_id = {project:String} AND experiment_id = {experiment:String}
       GROUP BY variant ORDER BY variant`,
      { project, experiment, metric },
    )
  }
}
