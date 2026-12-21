// Session replays: the chunks the worker stored, grouped into sessions.
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import type { Window } from '../../lib/http.ts'
import { Repository } from '../../../shared/di.ts'

const ISO = (c: string) => `formatDateTime(${c}, '%FT%T.%fZ', 'UTC')`
export type SessionRow = {
  session_id: string
  started_at: string
  ended_at: string
  user_id: string
  anonymous_id: string
  url: string
  user_agent: string
  chunks: number
  clicks: number
  errors: number
  requests: number
  bytes: number
}

@Repository(DB)
export class ReplayRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0, prefer_column_name_to_alias: 1 })
  }

  /** Sessions that began in the window, newest first: who, where, how long, and what happened. */
  sessions(project: string, w: Window, o: { people: string[]; errors: boolean; limit: number }) {
    return this.rows<SessionRow>(
      `SELECT session_id, ${ISO('min(started_at)')} AS started_at, ${ISO('max(ended_at)')} AS ended_at,
              argMaxIf(user_id, chunk, user_id != '') AS user_id, any(anonymous_id) AS anonymous_id, argMin(url, chunk) AS url, any(user_agent) AS user_agent,
              count() AS chunks, sum(clicks) AS clicks, sum(errors) AS errors, sum(requests) AS requests, sum(bytes) AS bytes
       FROM replay_chunks FINAL
       WHERE project_id = {project:String} AND started_at >= fromUnixTimestamp64Milli({from:Int64}) AND started_at < fromUnixTimestamp64Milli({to:Int64})
         AND (empty({people:Array(String)}) OR user_id IN {people:Array(String)} OR anonymous_id IN {people:Array(String)})
       GROUP BY session_id
       HAVING NOT {errors:Bool} OR errors > 0
       ORDER BY min(started_at) DESC LIMIT {limit:UInt32}`,
      { project, from: w.from, to: w.to, people: o.people, errors: o.errors, limit: o.limit },
    )
  }

  /** One session's chunks in order, as stored (base64 gzipped JSON), up to a total size. */
  chunks(project: string, session: string) {
    return this.rows<{ chunk: number; started_at: string; bytes: number; payload: string }>(
      `SELECT chunk, ${ISO('started_at')} AS started_at, bytes, payload FROM replay_chunks FINAL
       WHERE project_id = {project:String} AND session_id = {session:String} ORDER BY chunk LIMIT 2000`,
      { project, session },
    )
  }

  /** The session (and the moment) where a trace began in the browser. */
  byTrace(project: string, trace: string) {
    return this.rows<{ session_id: string; at: string }>(
      `SELECT session_id, ${ISO('min(started_at)')} AS at FROM replay_chunks
       WHERE project_id = {project:String} AND has(traces, {trace:String}) AND started_at > now() - INTERVAL 30 DAY
       GROUP BY session_id LIMIT 1`,
      { project, trace },
    )
  }
}
