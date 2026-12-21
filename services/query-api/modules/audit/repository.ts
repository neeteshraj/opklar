// Reading the audit trail. Writing is lib/audit.ts's alone, and nothing here changes or deletes an entry.
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'

export type AuditFilter = { project: string; from: number; to: number; actor?: string; outcome?: string; action?: string; limit: number }

export type AuditRow = {
  at: string
  actor_kind: string
  actor_id: string
  actor_email: string
  action: string
  target: string
  fields: string[]
  status: number
  outcome: string
  ip: string
  user_agent: string
}

@Repository(DB)
export class AuditRepository extends BaseRepository {
  constructor(db: Db) {
    // The formatted time is aliased `at`, as the column it formats: filters and sorting must read the column.
    super(db, { max_execution_time: 20, prefer_column_name_to_alias: 1 })
  }

  list(f: AuditFilter) {
    return this.rows<AuditRow>(
      `SELECT formatDateTime(at, '%FT%T.%fZ', 'UTC') AS at, actor_kind, actor_id, actor_email, action, target, fields, status, outcome, ip, user_agent
       FROM audit_log
       WHERE project_id = {project:String} AND at >= fromUnixTimestamp64Milli({from:Int64}) AND at < fromUnixTimestamp64Milli({to:Int64})
         AND ({actor:String} = '' OR actor_id = {actor:String} OR actor_email = {actor:String})
         AND ({outcome:String} = '' OR outcome = {outcome:String})
         AND ({action:String} = '' OR positionCaseInsensitive(action, {action:String}) > 0)
       ORDER BY at DESC LIMIT {limit:UInt32}`,
      { project: f.project, from: f.from, to: f.to, actor: f.actor ?? '', outcome: f.outcome ?? '', action: f.action ?? '', limit: f.limit },
    )
  }
}
