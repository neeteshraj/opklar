// The APIs, databases and caches services call, from client spans. Brokers (messaging.system) are left out: they are
// on each service's page and on the map.
import { between, type Db, windowParams } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import type { Window } from '../../lib/http.ts'
import { CALLED } from '../traces/repository.ts'

const TARGET = `coalesce(${CALLED}, 'unknown')`
/** A database or cache, named as on the service map. */
const STORE = `coalesce(nullIf(attributes['server.address'], ''), nullIf(attributes['net.peer.name'], ''), db_system)`
const ALL_CALLS = `project_id = {project:String} AND kind = 'client' AND attributes['messaging.system'] = '' AND ${between('timestamp')}`
const CALLS = `${ALL_CALLS} AND db_system = ''`
const NAME = `if(db_system != '', ${STORE}, ${TARGET})`
const STATS = `count() AS n, countIf(status_code = 2) AS failed, quantiles(0.5, 0.95, 0.99)(duration_ns) AS q`

export type Stats = { n: number; failed: number; q: number[] }

@Repository(DB)
export class ExternalRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 20, output_format_json_quote_64bit_integers: 0 })
  }

  /** Every target called in the window, whether it is one of the project's own services, or which kind of database or cache (`system`), and calls over time. */
  hosts(project: string, w: Window, step: number) {
    const params = { project, step, ...windowParams(w) }
    return Promise.all([
      this.rows<Stats & { target: string; system: string; callers: string[]; internal: number }>(
        `SELECT ${NAME} AS target, any(db_system) AS system, ${STATS}, groupUniqArray(20)(service) AS callers,
                target IN (SELECT DISTINCT service FROM spans WHERE project_id = {project:String} AND kind IN ('server', 'consumer') AND ${between('timestamp')}) AS internal
         FROM spans WHERE ${ALL_CALLS}
         GROUP BY target, db_system != '' ORDER BY n DESC LIMIT 200 BY system = ''`,
        params,
      ),
      this.rows<{ target: string; store: number; bucket: number; n: number }>(
        `SELECT ${NAME} AS target, db_system != '' AS store, toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket, count() AS n
         FROM spans WHERE ${ALL_CALLS} GROUP BY target, store, bucket ORDER BY bucket`,
        params,
      ),
    ])
  }

  /**
   * A database or cache, named as on the service map (server.address, else db.system): its operations and
   * tables, who calls it (and, without a service, all of them together), how it went over time, its slowest statements and its failures.
   */
  datastore(project: string, target: string, w: Window, step: number) {
    const params = { project, target, step, ...windowParams(w) }
    const scope = `project_id = {project:String} AND kind = 'client' AND db_system != '' AND ${between('timestamp')} AND ${STORE} = {target:String}`
    const statement = `coalesce(nullIf(attributes['db.query.text'], ''), nullIf(attributes['db.statement'], ''), name)`
    return Promise.all([
      this.rows<Stats & { system: string; operation: string; collection: string }>(
        `SELECT any(db_system) AS system,
                coalesce(nullIf(attributes['db.operation.name'], ''), nullIf(attributes['db.operation'], ''), splitByChar(' ', name)[1]) AS operation,
                coalesce(nullIf(attributes['db.collection.name'], ''), nullIf(attributes['db.sql.table'], ''), nullIf(attributes['db.mongodb.collection'], '')) AS collection,
                ${STATS}
         FROM spans WHERE ${scope} GROUP BY operation, collection ORDER BY n DESC LIMIT 100`,
        params,
      ),
      this.rows<Stats & { service: string }>(`SELECT service, ${STATS} FROM spans WHERE ${scope} GROUP BY GROUPING SETS ((service), ()) ORDER BY n DESC`, params),
      this.rows<{ bucket: number; n: number; failed: number; p95: number }>(
        `SELECT toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket, count() AS n, countIf(status_code = 2) AS failed, quantile(0.95)(duration_ns) AS p95
         FROM spans WHERE ${scope} GROUP BY bucket ORDER BY bucket`,
        params,
      ),
      // The slowest statements by their p95, with one example to open.
      this.rows<Stats & { statement: string; trace_id: string }>(
        `SELECT ${statement} AS statement, ${STATS}, argMax(trace_id, duration_ns) AS trace_id
         FROM spans WHERE ${scope} GROUP BY statement ORDER BY q[2] DESC LIMIT 20`,
        params,
      ),
      this.rows<{ time: string; trace_id: string; service: string; name: string; duration_ns: number; code: number; message: string }>(
        `SELECT formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS time, trace_id, service, name, duration_ns, 0 AS code, status_message AS message
         FROM spans WHERE ${scope} AND status_code = 2 ORDER BY timestamp DESC LIMIT 20`,
        params,
      ),
    ])
  }

  /** One target: its endpoints, who calls it (and, without a service, all of them together), the status codes it answers, how it went over time, and recent failures. */
  host(project: string, target: string, w: Window, step: number) {
    const params = { project, target, step, ...windowParams(w) }
    const scope = `${CALLS} AND ${TARGET} = {target:String}`
    return Promise.all([
      this.rows<Stats & { method: string; path: string }>(
        `SELECT http_method AS method,
                coalesce(nullIf(attributes['url.template'], ''), nullIf(http_route, ''), nullIf(path(attributes['url.full']), ''), nullIf(attributes['url.path'], ''), name) AS path,
                ${STATS}
         FROM spans WHERE ${scope} GROUP BY method, path ORDER BY n DESC LIMIT 100`,
        params,
      ),
      this.rows<Stats & { service: string }>(`SELECT service, ${STATS} FROM spans WHERE ${scope} GROUP BY GROUPING SETS ((service), ()) ORDER BY n DESC`, params),
      this.rows<{ code: number; n: number }>(`SELECT http_status_code AS code, count() AS n FROM spans WHERE ${scope} GROUP BY code ORDER BY code`, params),
      this.rows<{ bucket: number; n: number; failed: number; p95: number }>(
        `SELECT toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket, count() AS n, countIf(status_code = 2) AS failed, quantile(0.95)(duration_ns) AS p95
         FROM spans WHERE ${scope} GROUP BY bucket ORDER BY bucket`,
        params,
      ),
      this.rows<{ time: string; trace_id: string; service: string; name: string; duration_ns: number; code: number; message: string }>(
        `SELECT formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS time, trace_id, service, name, duration_ns, http_status_code AS code, status_message AS message
         FROM spans WHERE ${scope} AND status_code = 2 ORDER BY timestamp DESC LIMIT 20`,
        params,
      ),
    ])
  }
}
