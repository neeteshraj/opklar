// What exists, what just arrived, what failed: the menus and feeds behind the console.
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'

@Repository(DB)
export class CatalogRepository extends BaseRepository {
  constructor(db: Db) {
    // Output aliases such as "timestamp" are formatted strings; WHERE and ORDER BY must see the columns.
    super(db, { max_execution_time: 10, prefer_column_name_to_alias: 1 })
  }

  /** Approximate counts (no FINAL): this is a menu, not a report. */
  eventNames(project: string, days: number) {
    return this.rows(
      `SELECT event_name, toUInt64(count()) AS events, formatDateTime(max(timestamp), '%FT%TZ', 'UTC') AS last_seen
       FROM raw_events WHERE project_id = {project:String} AND timestamp > now() - INTERVAL {days:UInt32} DAY
       GROUP BY event_name ORDER BY events DESC LIMIT 1000`,
      { project, days },
    )
  }

  /** Top-level property keys of the event's latest 1000 occurrences, with how often each appears. */
  properties(project: string, event: string) {
    return this.rows(
      `SELECT key, toUInt32(count()) AS seen,
              anyHeavy(JSONType(properties, key)) AS type
       FROM (SELECT properties FROM raw_events
             WHERE project_id = {project:String} AND event_name = {event:String} AND timestamp > now() - INTERVAL 30 DAY
             ORDER BY timestamp DESC LIMIT 1000)
       ARRAY JOIN JSONExtractKeys(properties) AS key
       GROUP BY key ORDER BY seen DESC, key LIMIT 200`,
      { project, event },
    )
  }

  /** Newest first by arrival. Copies from redelivery are collapsed with LIMIT 1 BY. */
  recent(project: string, event: string | undefined, limit: number) {
    return this.rows(
      `SELECT event_id, event_name, formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS timestamp,
              formatDateTime(ingested_at, '%FT%T.%fZ', 'UTC') AS ingested_at,
              user_id, anonymous_id, experiment_id, variant, properties
       FROM raw_events
       WHERE project_id = {project:String} AND timestamp > now() - INTERVAL 1 DAY
         ${event ? 'AND event_name = {event:String}' : ''}
       ORDER BY ingested_at DESC LIMIT 1 BY event_id LIMIT {limit:UInt32}`,
      { project, event, limit },
    )
  }

  deadLetters(project: string, limit: number) {
    return this.rows(
      `SELECT formatDateTime(failed_at, '%FT%T.%fZ', 'UTC') AS failed_at, error_type, error_message, stack_hash, source, payload
       FROM dead_letters WHERE project_id = {project:String} ORDER BY failed_at DESC LIMIT {limit:UInt32}`,
      { project, limit },
    )
  }
}
