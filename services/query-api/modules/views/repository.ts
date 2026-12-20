// Saved views, stored like alert rules: the latest save wins, and a delete is a tombstone.
import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import type { ViewSpec } from './schema.ts'

type View = ViewSpec & { id: string; created_by: string; updated_at: string }

@Repository(DB)
export class ViewRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 10 })
  }

  async list(project: string): Promise<View[]> {
    const rows = await this.rows<{ id: string; spec: string; updated_at: string }>(
      `SELECT id, spec, formatDateTime(updated_at, '%FT%T.%fZ', 'UTC') AS updated_at FROM saved_views FINAL WHERE project_id = {project:String} AND NOT deleted LIMIT 2000`,
      { project },
    )
    return rows.map((r) => ({ ...JSON.parse(r.spec), id: r.id, updated_at: r.updated_at }))
  }

  async save(project: string, id: string, spec: ViewSpec & { created_by: string }, deleted = false) {
    await this.insert('saved_views', [{ project_id: project, id, spec: JSON.stringify(spec), updated_at: chTime(Date.now()), deleted }])
  }
}
