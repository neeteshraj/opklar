// The setup history, newest first (lib/history.ts writes it).
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'

export type ChangeRow = { at: string; kind: string; item_id: string; name: string; actor: string; action: string; before: string; after: string }

@Repository(DB)
export class HistoryRepository extends BaseRepository {
  constructor(db: Db) {
    // `at` is selected as text: the filter must see the column, not that alias.
    super(db, { max_execution_time: 20, prefer_column_name_to_alias: 1 })
  }

  /** A page of changes before `before` (ISO time), optionally of one kind or one item. */
  changes(project: string, f: { kind?: string; id?: string; before?: number; limit: number }) {
    return this.rows<ChangeRow>(
      `SELECT formatDateTime(at, '%FT%T.%fZ', 'UTC') AS at, kind, item_id, name, actor, action, before, after FROM setup_changes
       WHERE project_id = {project:String} AND ({kind:String} = '' OR kind = {kind:String}) AND ({id:String} = '' OR item_id = {id:String})
         AND at < fromUnixTimestamp64Milli({before:Int64})
       ORDER BY at DESC LIMIT {limit:UInt32}`,
      { project, kind: f.kind ?? '', id: f.id ?? '', before: f.before ?? Date.now() + 60_000, limit: f.limit },
    )
  }
}
