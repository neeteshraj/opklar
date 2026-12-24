// Log pipeline definitions, stored like SLOs, and recent logs to preview a pipeline on.
import type { LogRow } from '../../../shared/log.ts'
import type { Pipeline, PipelineSpec } from '../../../shared/log-pipeline.ts'
import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'

@Repository(DB)
export class PipelineRepository extends BaseRepository {
  constructor(db: Db) {
    // The preview names its formatted times after the columns: the filter and order must still read the columns.
    super(db, { max_execution_time: 20, prefer_column_name_to_alias: 1, output_format_json_quote_64bit_integers: 0 })
  }

  async list(project: string): Promise<Pipeline[]> {
    const rows = await this.rows<{ id: string; spec: string }>(`SELECT id, spec FROM log_pipelines FINAL WHERE project_id = {project:String} AND NOT deleted LIMIT 1000`, { project })
    return rows.map((r) => ({ ...JSON.parse(r.spec), id: r.id }))
  }

  async save(project: string, id: string, spec: PipelineSpec, deleted = false) {
    await this.insert('log_pipelines', [{ project_id: project, id, spec: JSON.stringify(spec), updated_at: chTime(Date.now()), deleted }])
  }

  /** The newest logs of the last hour, of these services when given: what a preview runs on. A sender whose clock is ahead has none of its lines in it. */
  recent(project: string, services: string[], limit: number) {
    return this.rows<LogRow>(
      `SELECT project_id, lower(hex(id)) AS id, formatDateTime(timestamp, '%F %T.%f', 'UTC') AS timestamp, formatDateTime(observed_timestamp, '%F %T.%f', 'UTC') AS observed_timestamp,
              trace_id, span_id, level, severity_number, severity_text, service, body, event_name, attributes, resource, scope
       FROM logs
       WHERE project_id = {project:String} AND timestamp >= now64(9) - INTERVAL 1 HOUR AND timestamp <= now64(9) ${services.length ? 'AND service IN {services:Array(String)}' : ''}
       ORDER BY timestamp DESC LIMIT {limit:UInt32}`,
      { project, services, limit },
    )
  }
}
