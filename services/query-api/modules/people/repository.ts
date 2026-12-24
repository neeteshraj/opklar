// People: who used the product (from events and replays), and one person's events, requests, logs and exceptions.
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { ENTRY } from '../traces/repository.ts'
import { Repository } from '../../../shared/di.ts'
import type { Window } from '../../lib/http.ts'

const BETWEEN = (col: string, p = 3) => `${col} >= toDateTime64({from:Float64}, ${p}, 'UTC') AND ${col} < toDateTime64({to:Float64}, ${p}, 'UTC')`
const ISO = (col: string) => `formatDateTime(${col}, '%FT%T.%fZ', 'UTC')`
/** Events the app sent, not the ones Opklar's own scripts send about a visit. */
const APPS = (name: string) => `${name} NOT IN ('$identify', '$web_vital')`
// An event's person: its user_id, else the user its anonymous_id was last linked to, else the anonymous_id.
const LINKED = `ids AS (SELECT anonymous_id, argMax(user_id, seen_at) AS linked FROM identities WHERE project_id = {project:String} GROUP BY anonymous_id)`

// Events and replays of theirs: signed in as them, or nobody signed in on a device of theirs. A device can have had someone else before or since.
const theirs = (user = 'user_id', device = 'anonymous_id') => `(${user} IN {ids:Array(String)} OR (${user} = '' AND ${device} IN {ids:Array(String)}))`
// A chunk holds a few seconds: an hour either side finds everything in the window.
const RECORDED = `project_id = {project:String} AND ${theirs()}
           AND started_at >= toDateTime64({from:Float64} - 3600, 3, 'UTC') AND started_at < toDateTime64({to:Float64} + 3600, 3, 'UTC')`

export type PersonRow = { person: string; events: number; replays: number; first_seen: string; last_seen: string; devices: number; last_event: string }
export type Item = { kind: 'event' | 'request' | 'log' | 'exception' | 'click' | 'page_error'; at: string; title: string; detail: string; service: string; trace_id: string; span_id: string; level: string; status: number; duration_ms: number; fingerprint: string; failed: number; session_id?: string }

@Repository(DB)
export class PeopleRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 20, prefer_column_name_to_alias: 1, output_format_json_quote_64bit_integers: 0 })
  }

  /**
   * People seen in the window, most recent first, optionally whose id or device holds `q`: whoever sent an event, was
   * recorded or has a name. A visitor whose browser only measured how fast the page was did nothing to look at.
   */
  list(project: string, w: Window, q: string) {
    const did = `e.event_name != '' AND ${APPS('e.event_name')}`
    return this.rows<PersonRow>(
      `WITH ${LINKED}
       SELECT if(e.user_id != '', e.user_id, if(ids.linked != '', ids.linked, e.anonymous_id)) AS person,
              countIf(${did}) AS events, uniqExactIf(e.session_id, e.event_name = '') AS replays,
              ${ISO('min(e.timestamp)')} AS first_seen, ${ISO('max(e.timestamp)')} AS last_seen,
              uniqExactIf(e.anonymous_id, e.anonymous_id != '') AS devices, argMaxIf(e.event_name, e.timestamp, ${did}) AS last_event
       FROM (
         SELECT user_id, anonymous_id, event_name, timestamp, '' AS session_id FROM raw_events
         WHERE project_id = {project:String} AND ${BETWEEN('timestamp')} AND (user_id != '' OR anonymous_id != '')
         UNION ALL
         SELECT user_id, anonymous_id, '' AS event_name, started_at AS timestamp, session_id FROM replay_chunks
         WHERE project_id = {project:String} AND ${BETWEEN('started_at')} AND (user_id != '' OR anonymous_id != '')
       ) AS e LEFT JOIN ids ON e.anonymous_id = ids.anonymous_id
       GROUP BY person
       HAVING countIf(e.event_name != '$web_vital' OR e.user_id != '' OR ids.linked != '') > 0 AND ({q:String} = '' OR positionCaseInsensitive(person, {q:String}) > 0 OR countIf(positionCaseInsensitive(e.anonymous_id, {q:String}) > 0) > 0)
       ORDER BY max(e.timestamp) DESC LIMIT 200`,
      { project, q, from: w.from / 1000, to: w.to / 1000 },
    )
  }

  /** Every id that is this person: the id itself, the user an anonymous id was linked to, and that user's devices. */
  async ids(project: string, id: string, most = 50) {
    const [link] = await this.rows<{ user: string }>(
      `SELECT argMax(user_id, seen_at) AS user FROM identities WHERE project_id = {project:String} AND anonymous_id = {id:String}`,
      { project, id },
    )
    const user = link?.user || id
    const devices = await this.rows<{ anonymous_id: string }>(
      `SELECT anonymous_id FROM identities WHERE project_id = {project:String} AND user_id = {user:String} GROUP BY anonymous_id LIMIT {most:UInt32}`,
      { project, user, most },
    )
    return { user, ids: [...new Set([user, id, ...devices.map((d) => d.anonymous_id)])] }
  }

  /** Whether a replay of theirs is kept: a quiet visit leaves nothing else. */
  async recorded(project: string, ids: string[], w: Window) {
    return (await this.rows(`SELECT 1 FROM replay_chunks WHERE ${RECORDED} LIMIT 1`, { project, ids, from: w.from / 1000, to: w.to / 1000 })).length > 0
  }

  /** The person's items of each kind in the window, newest first, at most `limit` of each. */
  timeline(project: string, ids: string[], w: Window, limit: number) {
    const params = { project, ids, limit, from: w.from / 1000, to: w.to / 1000 }
    const empty = `'' AS service, '' AS trace_id, '' AS span_id, '' AS level, toUInt16(0) AS status, toFloat64(0) AS duration_ms, '' AS fingerprint, toUInt8(0) AS failed`
    return Promise.all([
      this.rows<Item>(
        `SELECT 'event' AS kind, ${ISO('timestamp')} AS at, event_name AS title, properties AS detail, ${empty}
         FROM raw_events WHERE project_id = {project:String} AND ${BETWEEN('timestamp')} AND ${theirs()} AND event_name != '$web_vital'
         ORDER BY timestamp DESC LIMIT {limit:UInt32}`,
        params,
      ),
      this.rows<Item>(
        `SELECT 'request' AS kind, ${ISO('timestamp')} AS at, name AS title, if(http_route != '', concat(http_method, ' ', http_route), '') AS detail, service, trace_id, span_id,
                '' AS level, http_status_code AS status, duration_ns / 1e6 AS duration_ms, '' AS fingerprint, toUInt8(status_code = 2) AS failed
         FROM spans WHERE project_id = {project:String} AND ${BETWEEN('timestamp', 9)} AND enduser_id IN {ids:Array(String)} AND ${ENTRY}
         ORDER BY timestamp DESC LIMIT {limit:UInt32}`,
        params,
      ),
      this.rows<Item>(
        `SELECT 'log' AS kind, ${ISO('timestamp')} AS at, substring(body, 1, 300) AS title, '' AS detail, service, trace_id, span_id, level,
                toUInt16(0) AS status, toFloat64(0) AS duration_ms, '' AS fingerprint, toUInt8(level IN ('error', 'fatal')) AS failed
         FROM logs WHERE project_id = {project:String} AND ${BETWEEN('timestamp', 9)} AND enduser_id IN {ids:Array(String)}
         ORDER BY timestamp DESC LIMIT {limit:UInt32}`,
        params,
      ),
      this.rows<Item>(
        `SELECT 'exception' AS kind, ${ISO('timestamp')} AS at, type AS title, substring(message, 1, 300) AS detail, service, trace_id, span_id, '' AS level,
                toUInt16(0) AS status, toFloat64(0) AS duration_ms, toString(fingerprint) AS fingerprint, toUInt8(1) AS failed
         FROM exceptions WHERE project_id = {project:String} AND ${BETWEEN('timestamp', 9)}
           AND coalesce(nullIf(attributes['enduser.id'], ''), attributes['user.id']) IN {ids:Array(String)}
           AND source != 'page' -- those come from the replays below, with the moment to watch
         ORDER BY timestamp DESC LIMIT {limit:UInt32}`,
        params,
      ),
      // From session replays: what they clicked in anger or in vain, and errors the page threw.
      this.rows<Item>(
        `SELECT 'click' AS kind, ${ISO('f_at')} AS at, concat(if(f_kind = 'rage', 'Rage clicks on ', 'Dead click on '), if(f_text != '', concat('“', f_text, '”'), f_target)) AS title,
                if(path(f_url) = '', '/', path(f_url)) AS detail, ${empty}, session_id
         FROM replay_chunks FINAL ARRAY JOIN frust_kind AS f_kind, frust_target AS f_target, frust_text AS f_text, frust_url AS f_url, frust_at AS f_at
         WHERE ${RECORDED} AND ${BETWEEN('f_at')} ORDER BY f_at DESC LIMIT {limit:UInt32}`,
        params,
      ),
      this.rows<Item>(
        `SELECT 'page_error' AS kind, ${ISO('e_at')} AS at, e_message AS title, if(path(url) = '', '/', path(url)) AS detail, ${empty.replace('toUInt8(0) AS failed', 'toUInt8(1) AS failed')}, session_id
         FROM replay_chunks FINAL ARRAY JOIN error_message AS e_message, error_at AS e_at
         WHERE ${RECORDED} AND ${BETWEEN('e_at')} ORDER BY e_at DESC LIMIT {limit:UInt32}`,
        params,
      ),
    ])
  }

  /**
   * Who an incident touched: the people whose requests failed in the window (of these services, if named), or
   * who hit this exception group; what each was doing just before; and the operations that failed for them.
   */
  impact(project: string, w: Window, services: string[], fingerprint: string | null, limit: number) {
    const params = { project, services, fingerprint: fingerprint ?? '', limit, from: w.from / 1000, to: w.to / 1000 }
    const hit = fingerprint
      ? `(SELECT coalesce(nullIf(attributes['enduser.id'], ''), attributes['user.id']) AS person, timestamp, concat(service, ', ', operation) AS what FROM exceptions
          WHERE project_id = {project:String} AND ${BETWEEN('timestamp', 9)} AND fingerprint = {fingerprint:String}
            AND coalesce(nullIf(attributes['enduser.id'], ''), attributes['user.id']) != '')`
      : `(SELECT enduser_id AS person, timestamp, concat(service, ', ', name) AS what FROM spans
          WHERE project_id = {project:String} AND ${BETWEEN('timestamp', 9)} AND ${ENTRY} AND status_code = 2 AND enduser_id != ''
            ${services.length ? 'AND service IN {services:Array(String)}' : ''})`
    const people = `affected AS (SELECT person, count() AS failures, min(timestamp) AS first_at, max(timestamp) AS last_at, groupUniqArray(3)(what) AS ops FROM ${hit} GROUP BY person)`
    return Promise.all([
      this.rows<{ people: string; failures: string }>(`WITH ${people} SELECT toUInt64(count()) AS people, toUInt64(sum(failures)) AS failures FROM affected`, params),
      this.rows<{ person: string; failures: string; first_at: string; last_at: string; ops: string[]; doing: string }>(
        `WITH ${people},
           before AS (SELECT if(e.user_id != '', e.user_id, e.anonymous_id) AS person, e.event_name, e.timestamp FROM raw_events AS e
                      WHERE e.project_id = {project:String} AND e.timestamp >= toDateTime64({from:Float64} - 3600, 3, 'UTC') AND e.timestamp < toDateTime64({to:Float64}, 3, 'UTC')
                        AND (e.user_id IN (SELECT person FROM affected) OR e.anonymous_id IN (SELECT person FROM affected)) AND ${APPS('e.event_name')})
         SELECT a.person AS person, toUInt64(a.failures) AS failures, ${ISO('a.first_at')} AS first_at, ${ISO('a.last_at')} AS last_at, a.ops AS ops,
                argMaxIf(b.event_name, b.timestamp, b.timestamp <= a.first_at) AS doing
         FROM affected AS a LEFT JOIN before AS b ON b.person = a.person
         GROUP BY a.person, a.failures, a.first_at, a.last_at, a.ops
         ORDER BY a.failures DESC, a.last_at DESC LIMIT {limit:UInt32}`,
        params,
      ),
      this.rows<{ what: string; people: string; failures: string }>(
        `SELECT what, toUInt64(uniqExact(person)) AS people, toUInt64(count()) AS failures FROM ${hit} GROUP BY what ORDER BY people DESC LIMIT 8`,
        params,
      ),
      // What they were trying to do: the product events they sent in the hour before and during it.
      this.rows<{ event_name: string; people: string }>(
        `WITH ${people}
         SELECT event_name, toUInt64(uniqExact(if(user_id != '', user_id, anonymous_id))) AS people FROM raw_events
         WHERE project_id = {project:String} AND timestamp >= toDateTime64({from:Float64} - 3600, 3, 'UTC') AND timestamp < toDateTime64({to:Float64}, 3, 'UTC')
           AND (user_id IN (SELECT person FROM affected) OR anonymous_id IN (SELECT person FROM affected)) AND ${APPS('event_name')}
         GROUP BY event_name ORDER BY people DESC LIMIT 8`,
        params,
      ),
    ])
  }

  // ---------- erasure ----------

  /** Where a person's data lives, and how each table names them. Rollups and metrics hold no one's identity. What someone else did signed in on the same device stays. */
  private static readonly ERASE: { table: string; who: string }[] = [
    { table: 'raw_events', who: theirs() },
    { table: 'identities', who: 'user_id IN {ids:Array(String)} OR anonymous_id IN {ids:Array(String)}' },
    { table: 'spans', who: 'enduser_id IN {ids:Array(String)}' },
    { table: 'logs', who: 'enduser_id IN {ids:Array(String)}' },
    { table: 'exceptions', who: theirs("coalesce(nullIf(attributes['enduser.id'], ''), attributes['user.id'])", "attributes['anonymous.id']") },
    { table: 'replay_chunks', who: theirs() },
  ]

  /** How many rows of each table are the person's. */
  async held(project: string, ids: string[]) {
    const counts = await Promise.all(
      PeopleRepository.ERASE.map(async ({ table, who }) => {
        const result = await this.db.query({ query: `SELECT count() AS n FROM ${table} WHERE project_id = {project:String} AND (${who})`, query_params: { project, ids }, format: 'JSONEachRow', clickhouse_settings: { max_execution_time: 300 } })
        const [row] = await result.json<{ n: string }>()
        return [table, Number(row?.n ?? 0)] as const
      }),
    )
    return Object.fromEntries(counts) as Record<string, number>
  }

  /**
   * Deletes the person's rows. Lightweight deletes hide them at once and wait until done; APPLY DELETED MASK
   * then rewrites the parts that held them in the background, so the bytes leave the disk (and object storage)
   * too, not only at some later merge.
   */
  async erase(project: string, ids: string[], tables: string[]) {
    for (const { table, who } of PeopleRepository.ERASE.filter((t) => tables.includes(t.table))) {
      await this.db.command({
        query: `DELETE FROM ${table} WHERE project_id = {project:String} AND (${who})`,
        query_params: { project, ids },
        clickhouse_settings: { lightweight_deletes_sync: '2', max_execution_time: 600 },
      })
      await this.db.command({ query: `ALTER TABLE ${table} APPLY DELETED MASK`, clickhouse_settings: { mutations_sync: '0' } })
    }
  }
}
