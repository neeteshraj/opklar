// Session replays: the chunks the worker stored, grouped into sessions.
import { attributeFilters, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import type { Window } from '../../lib/http.ts'
import { isShare, type ReplaysQuery } from '../dashboards/schema.ts'
import { ENTRY } from '../traces/repository.ts'
import type { Cause } from './cause.ts'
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
  rage_clicks: number
  dead_clicks: number
  bytes: number
}
export type ReleaseRow = { service: string; release: string; sessions: number; failed_sessions: number; people: number; hit_people: number; errors: number; first_seen: string; last_seen: string }
export type HitRow = { session_id: string; user_id: string; anonymous_id: string; url: string; at: string; n: number }
export type FrustrationRow = { kind: string; target: string; text: string; path: string; n: number; sessions: number; last_at: string; session_id: string; at: string }

/** Whose visit it was: who signed in, else the browser. */
const PERSON = `if(user_id != '', user_id, anonymous_id)`
/** The apps and the release a query names. */
const APP = `(empty({services:Array(String)}) OR service IN {services:Array(String)}) AND ({release:String} = '' OR release = {release:String})`

/** The moments a query is about, one row each (a rage or dead click; for a share, an error in the page), and what it groups them by. */
function moments(project: string, q: ReplaysQuery, w: Window) {
  const page = `if(path(f_url) = '', '/', path(f_url))`
  return {
    label: { page, element: 'f_target', kind: 'f_kind', service: 'service', release: 'release', none: `''` }[q.group_by ?? 'none'],
    rows: `FROM replay_chunks FINAL
       ARRAY JOIN ${isShare(q) ? 'error_at AS f_at, arrayWithConstant(length(error_at), url) AS f_url' : 'frust_kind AS f_kind, frust_target AS f_target, frust_url AS f_url, frust_at AS f_at'}
       -- A chunk holds a few seconds: an hour either side of the window finds every moment in it.
       WHERE project_id = {project:String}
         AND started_at >= fromUnixTimestamp64Milli({from:Int64}) - INTERVAL 1 HOUR AND started_at < fromUnixTimestamp64Milli({to:Int64}) + INTERVAL 1 HOUR
         AND f_at >= fromUnixTimestamp64Milli({from:Int64}) AND f_at < fromUnixTimestamp64Milli({to:Int64}) AND ${APP}
         ${isShare(q) ? '' : `AND ({kind:String} = '' OR f_kind = {kind:String}) AND ({page:String} = '' OR ${page} = {page:String}) AND ({element:String} = '' OR f_target = {element:String})`}`,
    params: { project, from: w.from, to: w.to, services: q.service ?? [], release: q.release ?? '', kind: q.kind ?? '', page: q.page ?? '', element: q.element ?? '' },
  }
}

@Repository(DB)
export class ReplayRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0, prefer_column_name_to_alias: 1 })
  }

  /** Sessions that began in the window, newest first: who, where, how long, and what happened. */
  sessions(project: string, w: Window, o: { people: string[]; errors: boolean; frustrated: boolean; limit: number }) {
    return this.rows<SessionRow>(
      `SELECT session_id, ${ISO('min(started_at)')} AS started_at, ${ISO('max(ended_at)')} AS ended_at,
              argMaxIf(user_id, chunk, user_id != '') AS user_id, any(anonymous_id) AS anonymous_id, argMin(url, chunk) AS url, any(user_agent) AS user_agent,
              count() AS chunks, sum(clicks) AS clicks, sum(errors) AS errors, sum(requests) AS requests,
              sum(rage_clicks) AS rage_clicks, sum(dead_clicks) AS dead_clicks, sum(bytes) AS bytes
       FROM replay_chunks FINAL
       WHERE project_id = {project:String} AND started_at >= fromUnixTimestamp64Milli({from:Int64}) AND started_at < fromUnixTimestamp64Milli({to:Int64})
         AND (empty({people:Array(String)}) OR user_id IN {people:Array(String)} OR anonymous_id IN {people:Array(String)})
       GROUP BY session_id
       -- Aggregates, not their aliases: with prefer_column_name_to_alias the names here would mean the columns.
       HAVING (NOT {errors:Bool} OR sum(errors) > 0) AND (NOT {frustrated:Bool} OR sum(rage_clicks) + sum(dead_clicks) > 0)
       ORDER BY min(started_at) DESC LIMIT {limit:UInt32}`,
      { project, from: w.from, to: w.to, people: o.people, errors: o.errors, frustrated: o.frustrated, limit: o.limit },
    )
  }

  /**
   * Each release of each app in the window: its visits and people, and how many of them met an error in the page.
   * Newest first, by when the release was first seen (recordings are kept 30 days).
   */
  releases(project: string, w: Window) {
    return this.rows<ReleaseRow>(
      `SELECT r.service AS service, r.release AS release, r.n_sessions AS sessions, r.n_failed AS failed_sessions, r.n_people AS people, r.n_hit AS hit_people, r.n_errors AS errors,
              ${ISO('f.first_at')} AS first_seen, ${ISO('r.last_at')} AS last_seen
       FROM (
         SELECT service, release, uniqExact(session_id) AS n_sessions, uniqExactIf(session_id, errors > 0) AS n_failed,
                uniqExact(${PERSON}) AS n_people, uniqExactIf(${PERSON}, errors > 0) AS n_hit, sum(errors) AS n_errors, max(started_at) AS last_at
         FROM replay_chunks FINAL
         WHERE project_id = {project:String} AND started_at >= fromUnixTimestamp64Milli({from:Int64}) AND started_at < fromUnixTimestamp64Milli({to:Int64})
         GROUP BY service, release
       ) AS r
       INNER JOIN (SELECT service, release, min(started_at) AS first_at FROM replay_chunks WHERE project_id = {project:String} GROUP BY service, release) AS f
         ON f.service = r.service AND f.release = r.release
       ORDER BY f.first_at DESC LIMIT 200`,
      { project, from: w.from, to: w.to },
    )
  }

  /** One session's chunks in order, as stored (base64 gzipped JSON), up to a total size. */
  chunks(project: string, session: string) {
    return this.rows<{ chunk: number; started_at: string; ended_at: string; user_id: string; anonymous_id: string; user_agent: string; bytes: number; payload: string }>(
      `SELECT chunk, ${ISO('started_at')} AS started_at, ${ISO('ended_at')} AS ended_at, user_id, anonymous_id, user_agent, bytes, payload FROM replay_chunks FINAL
       WHERE project_id = {project:String} AND session_id = {session:String} ORDER BY chunk LIMIT 2000`,
      { project, session },
    )
  }

  /**
   * The elements people fought with most: per element and page, how many rage or dead clicks, in how many
   * sessions, and the latest one to watch.
   */
  frustration(project: string, w: Window) {
    return this.rows<FrustrationRow>(
      `SELECT f_kind AS kind, f_target AS target, any(f_text) AS text, path(f_url) AS path, count() AS n, uniqExact(session_id) AS sessions,
              ${ISO('max(f_at)')} AS last_at, argMax(session_id, f_at) AS session_id, ${ISO('max(f_at)')} AS at
       FROM replay_chunks FINAL
       ARRAY JOIN frust_kind AS f_kind, frust_target AS f_target, frust_text AS f_text, frust_url AS f_url, frust_at AS f_at
       WHERE project_id = {project:String} AND started_at >= fromUnixTimestamp64Milli({from:Int64}) AND started_at < fromUnixTimestamp64Milli({to:Int64})
       GROUP BY kind, target, path
       ORDER BY n DESC LIMIT 100`,
      { project, from: w.from, to: w.to },
    )
  }

  /** Rage and dead clicks per bucket, or the sessions that had one, each at its first click in the window. */
  series(project: string, q: ReplaysQuery, w: Window, step: number) {
    const { label, rows, params } = moments(project, q, w)
    const at = q.measure === 'sessions' ? 'min(f_at)' : 'f_at'
    return this.rows<{ bucket: number; label: string; n: number }>(
      `SELECT toUnixTimestamp(toStartOfInterval(click_at, toIntervalSecond({step:UInt32}))) AS bucket, series_label AS label, count() AS n
       FROM (
         SELECT ${at} AS click_at, ${label} AS series_label
         ${rows}
         ${q.measure === 'sessions' ? 'GROUP BY session_id, series_label' : ''}
       )
       GROUP BY bucket, label ORDER BY bucket`,
      { ...params, step },
    )
  }

  /**
   * The share of visits (or of people) that met no error in the page, and of how many, per step. Steps are counted
   * from `origin`: 0 for the clock's own, or so that a rule's window is one step and not parts of two.
   */
  shares(project: string, q: ReplaysQuery, w: Window, step: number, origin: number) {
    const who = q.measure === 'error_free_people' ? PERSON : 'session_id'
    return this.rows<{ bucket: number; label: string; n: number; share: number }>(
      `SELECT toUInt32(intDiv({origin:Int64} + intDiv(toUnixTimestamp64Milli(started_at) - {origin:Int64}, {step:Int64}) * {step:Int64}, 1000)) AS bucket,
              ${q.group_by ?? `''`} AS label, uniqExact(${who}) AS n, 1 - uniqExactIf(${who}, errors > 0) / n AS share
       FROM replay_chunks FINAL
       WHERE project_id = {project:String} AND started_at >= fromUnixTimestamp64Milli({from:Int64}) AND started_at < fromUnixTimestamp64Milli({to:Int64}) AND ${APP}
       GROUP BY bucket, label HAVING n >= {min:UInt32} ORDER BY bucket`,
      { project, from: w.from, to: w.to, origin, step: step * 1000, services: q.service ?? [], release: q.release ?? '', min: q.min_visits ?? 1 },
    )
  }

  /** For each of those series, its latest click (or error): the replay to watch, and when. */
  latest(project: string, q: ReplaysQuery, w: Window) {
    const { label, rows, params } = moments(project, q, w)
    return this.rows<{ label: string; session_id: string; at: string }>(
      `SELECT ${label} AS label, argMax(session_id, f_at) AS session_id, ${ISO('max(f_at)')} AS at
       ${rows}
       GROUP BY label ORDER BY max(f_at) DESC LIMIT 1000`,
      params,
    )
  }

  /** The latest sessions something happened to: joined by trace, each at the part that made the request, or at the click or the error. */
  touched(project: string, c: Cause, w: Window) {
    if (c.kind === 'replays') {
      const { rows, params } = moments(project, c.q, w)
      return this.rows<HitRow>(
        `SELECT session_id, argMax(user_id, chunk) AS user_id, any(anonymous_id) AS anonymous_id, argMax(f_url, f_at) AS url, ${ISO('max(f_at)')} AS at, count() AS n
         ${rows}
         GROUP BY session_id ORDER BY max(f_at) DESC LIMIT 20`,
        params,
      )
    }
    const params: Record<string, unknown> = { project, from: w.from, to: w.to }
    const where = ["project_id = {project:String} AND trace_id != ''", 'timestamp >= fromUnixTimestamp64Milli({from:Int64}) AND timestamp < fromUnixTimestamp64Milli({to:Int64})']
    const only = (sql: string, name: string, value: unknown) => {
      where.push(sql)
      params[name] = value
    }
    if (c.service?.length) only('service IN {services:Array(String)}', 'services', c.service)
    if (c.kind === 'exceptions') {
      if (c.type) only('type = {type:String}', 'type', c.type)
      if (c.fingerprint) only('fingerprint = {fp:String}', 'fp', c.fingerprint)
    } else {
      if (!c.every) where.push(ENTRY)
      if (c.operation) only('name = {operation:String}', 'operation', c.operation)
      if (c.slower_ms === undefined) where.push('status_code = 2')
      else only('duration_ns > {slower:Float64} * 1000000', 'slower', c.slower_ms)
      where.push(...attributeFilters(c.where, params))
    }
    return this.rows<HitRow>(
      `WITH (
         SELECT groupArray(toString(id)) FROM (
           -- ponytail: the latest 5000 traces; more only matter past the 20 sessions shown.
           SELECT trace_id AS id FROM ${c.kind === 'exceptions' ? 'exceptions' : 'spans'} WHERE ${where.join(' AND ')}
           GROUP BY trace_id ORDER BY max(timestamp) DESC LIMIT 5000
         )
       ) AS hit
       SELECT session_id, argMax(user_id, chunk) AS user_id, any(anonymous_id) AS anonymous_id, argMax(url, chunk) AS url,
              ${ISO('max(started_at)')} AS at, length(groupUniqArrayArray(arrayFilter(t -> has(hit, t), traces))) AS n
       FROM replay_chunks FINAL
       -- A page's clock and the server's may differ, and a request may outlive the part that sent it.
       WHERE project_id = {project:String} AND hasAny(traces, hit)
         AND started_at >= fromUnixTimestamp64Milli({from:Int64}) - INTERVAL 1 HOUR AND started_at < fromUnixTimestamp64Milli({to:Int64}) + INTERVAL 1 HOUR
       GROUP BY session_id ORDER BY max(started_at) DESC LIMIT 20`,
      params,
    )
  }

  /** The latest sessions whose page threw one of these exceptions, each at its last. */
  threw(project: string, c: Extract<Cause, { kind: 'exceptions' }>, w: Window) {
    return this.rows<HitRow>(
      `SELECT attributes['session.id'] AS session_id, argMax(attributes['enduser.id'], timestamp) AS user_id, any(attributes['anonymous.id']) AS anonymous_id,
              argMax(attributes['url.path'], timestamp) AS url, ${ISO('max(timestamp)')} AS at, count() AS n
       FROM exceptions FINAL
       WHERE project_id = {project:String} AND source = 'page' AND timestamp >= fromUnixTimestamp64Milli({from:Int64}) AND timestamp < fromUnixTimestamp64Milli({to:Int64})
         AND (empty({services:Array(String)}) OR service IN {services:Array(String)}) AND ({type:String} = '' OR type = {type:String}) AND ({fp:String} = '' OR toString(fingerprint) = {fp:String})
       GROUP BY session_id ORDER BY max(timestamp) DESC LIMIT 20`,
      { project, from: w.from, to: w.to, services: c.service ?? [], type: c.type ?? '', fp: c.fingerprint ?? '' },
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
