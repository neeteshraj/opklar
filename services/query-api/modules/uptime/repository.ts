// Uptime checks and their results in ClickHouse; each check's state, when it last ran, and the runner's
// lock in Redis.
import { randomBytes } from 'node:crypto'
import type { Redis } from 'ioredis'
import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB, REDIS } from '../../lib/core.ts'
import type { ProbeResult } from '../../lib/probe.ts'
import { Repository } from '../../../shared/di.ts'
import type { Check, CheckSpec, CheckState, ProbeLocation } from './schema.ts'
import type { UptimeQuery } from '../dashboards/schema.ts'

const STATE = 'uptime:state'
/**
 * Which rows count towards availability. Probes inside planned maintenance do not count. A check probed from several places records its own outcome after each
 * step (location "*", following its quorum): those rows decide its availability, and its places' rows only its
 * response times. A check probed from one place counts that place's rows.
 */
export const AVAILABILITY = `(location = '*') = has({multi:Array(String)}, check_id) AND NOT maintenance`
export const PROBES = `location != '*'`
const LAST = 'uptime:last'

@Repository(DB, REDIS)
export class UptimeRepository extends BaseRepository {
  private readonly redis: Redis

  constructor(db: Db, redis: Redis) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0, prefer_column_name_to_alias: 1 })
    this.redis = redis
  }

  private static parse(rows: { project_id: string; id: string; spec: string }[]): Check[] {
    return rows.map((r) => ({ ...(JSON.parse(r.spec) as CheckSpec), id: r.id, project: r.project_id }))
  }

  async all(): Promise<Check[]> {
    return UptimeRepository.parse(await this.rows(`SELECT project_id, id, spec FROM uptime_checks FINAL WHERE NOT deleted LIMIT 10000`))
  }
  async list(project: string): Promise<Check[]> {
    return UptimeRepository.parse(await this.rows(`SELECT project_id, id, spec FROM uptime_checks FINAL WHERE project_id = {project:String} AND NOT deleted LIMIT 1000`, { project }))
  }
  async get(project: string, id: string): Promise<Check | null> {
    return UptimeRepository.parse(await this.rows(`SELECT project_id, id, spec FROM uptime_checks FINAL WHERE project_id = {project:String} AND id = {id:String} AND NOT deleted`, { project, id }))[0] ?? null
  }
  async save(project: string, id: string, spec: CheckSpec, deleted = false) {
    await this.recordChange('uptime_check', project, id, spec.name, await this.get(project, id), spec, deleted)
    return this.insert('uptime_checks', [{ project_id: project, id, spec: JSON.stringify(spec), updated_at: chTime(Date.now()), deleted }])
  }

  record(results: { check: Check; result: ProbeResult; at: number; location: string; maintenance?: boolean }[]) {
    if (!results.length) return
    return this.insert(
      'uptime_results',
      results.map(({ check, result, at, location, maintenance }) => ({
        maintenance: !!maintenance,
        project_id: check.project,
        check_id: check.id,
        location,
        at: chTime(at),
        ok: result.ok,
        status: result.status,
        // Browser checks' page timings, as web vitals; null for other checks.
        ...vitalsOf(result),
        duration_ms: result.duration_ms,
        error: result.error,
        cert_expires_at: result.cert_expires_at ? result.cert_expires_at.replace('T', ' ').slice(0, 19) : null,
      })),
    )
  }

  /** Per check: availability and response time over the last day, week and month, and the latest certificate expiry. */
  summary(project: string, ids: string[], multi: string[]) {
    return this.rows<{ check_id: string; day_ok: number; day_n: number; week_ok: number; week_n: number; month_ok: number; month_n: number; avg_ms: number; p95_ms: number; cert: string | null }>(
      `SELECT check_id,
              countIf(ok AND at > now() - INTERVAL 1 DAY AND ${AVAILABILITY}) AS day_ok, countIf(at > now() - INTERVAL 1 DAY AND ${AVAILABILITY}) AS day_n,
              countIf(ok AND at > now() - INTERVAL 7 DAY AND ${AVAILABILITY}) AS week_ok, countIf(at > now() - INTERVAL 7 DAY AND ${AVAILABILITY}) AS week_n,
              countIf(ok AND ${AVAILABILITY}) AS month_ok, countIf(${AVAILABILITY}) AS month_n,
              avgIf(duration_ms, ok AND duration_ms > 0 AND at > now() - INTERVAL 1 DAY AND ${PROBES}) AS avg_ms,
              quantileIf(0.95)(duration_ms, ok AND duration_ms > 0 AND at > now() - INTERVAL 1 DAY AND ${PROBES}) AS p95_ms,
              formatDateTime(argMaxIf(cert_expires_at, at, ${PROBES}), '%FT%TZ', 'UTC') AS cert
       FROM uptime_results
       WHERE project_id = {project:String} AND check_id IN {ids:Array(String)} AND at > now() - INTERVAL 30 DAY
       GROUP BY check_id`,
      { project, ids, multi },
    )
  }

  /** The last day in buckets, for each check's bar: probes, failures and mean response time per bucket. */
  bars(project: string, ids: string[], hours: number, buckets: number, multi: string[]) {
    return this.rows<{ check_id: string; t: number; n: number; failed: number; avg_ms: number }>(
      `SELECT check_id, toUnixTimestamp(toStartOfInterval(at, toIntervalSecond({step:UInt32}))) AS t, countIf(${AVAILABILITY}) AS n, countIf(NOT ok AND ${AVAILABILITY}) AS failed, avgIf(duration_ms, ok AND duration_ms > 0 AND ${PROBES}) AS avg_ms
       FROM uptime_results
       WHERE project_id = {project:String} AND check_id IN {ids:Array(String)} AND at > now() - toIntervalHour({hours:UInt32})
       GROUP BY check_id, t ORDER BY t`,
      { project, ids, hours, multi, step: Math.max(60, Math.floor((hours * 3600) / buckets)) },
    )
  }

  /** The latest probes of one check, newest first. */
  recent(project: string, id: string, limit: number) {
    return this.rows<{ at: string; location: string; ok: boolean; status: number; duration_ms: number; error: string }>(
      `SELECT formatDateTime(at, '%FT%T.%fZ', 'UTC') AS at, location, ok, status, duration_ms, error FROM uptime_results
       WHERE project_id = {project:String} AND check_id = {id:String} AND ${PROBES} ORDER BY at DESC LIMIT {limit:UInt32}`,
      { project, id, limit },
    )
  }

  // ---------- state, and when each check last ran ----------

  async states(checks: Pick<Check, 'project' | 'id'>[]): Promise<(CheckState | null)[]> {
    if (!checks.length) return []
    return (await this.redis.hmget(STATE, ...checks.map((c) => `${c.project}:${c.id}`))).map((s) => (s ? JSON.parse(s) : null))
  }
  setState(c: Pick<Check, 'project' | 'id'>, s: CheckState) {
    return this.redis.hset(STATE, `${c.project}:${c.id}`, JSON.stringify(s))
  }
  /** A browser check's web vitals over time: p75 of each, per bucket. */
  vitals(project: string, id: string, from: number, to: number, step: number) {
    return this.rows<{ t: number; ttfb: number | null; lcp: number | null; cls: number | null; load: number | null; n: number }>(
      `SELECT toUnixTimestamp(toStartOfInterval(at, toIntervalSecond({step:UInt32}))) AS t,
              quantileIf(0.75)(ttfb_ms, ttfb_ms IS NOT NULL) AS ttfb, quantileIf(0.75)(lcp_ms, lcp_ms IS NOT NULL) AS lcp,
              quantileIf(0.75)(cls, cls IS NOT NULL) AS cls, quantileIf(0.75)(load_ms, load_ms IS NOT NULL) AS load, count() AS n
       FROM uptime_results
       WHERE project_id = {project:String} AND check_id = {id:String} AND at >= fromUnixTimestamp64Milli({from:Int64}) AND at < fromUnixTimestamp64Milli({to:Int64})
         AND (lcp_ms IS NOT NULL OR ttfb_ms IS NOT NULL)
       GROUP BY t ORDER BY t`,
      { project, id, from, to, step },
    )
  }

  /** Each browser check's web vitals over a window: p75 of each. */
  vitalsByCheck(project: string, ids: string[], from: number, to: number) {
    if (!ids.length) return Promise.resolve([])
    return this.rows<{ check_id: string; ttfb: number | null; lcp: number | null; cls: number | null; load: number | null; n: number }>(
      `SELECT check_id, quantileIf(0.75)(ttfb_ms, ttfb_ms IS NOT NULL) AS ttfb, quantileIf(0.75)(lcp_ms, lcp_ms IS NOT NULL) AS lcp,
              quantileIf(0.75)(cls, cls IS NOT NULL) AS cls, quantileIf(0.75)(load_ms, load_ms IS NOT NULL) AS load, count() AS n
       FROM uptime_results
       WHERE project_id = {project:String} AND check_id IN {ids:Array(String)} AND at >= fromUnixTimestamp64Milli({from:Int64}) AND at < fromUnixTimestamp64Milli({to:Int64})
         AND (lcp_ms IS NOT NULL OR ttfb_ms IS NOT NULL)
       GROUP BY check_id`,
      { project, ids, from, to },
    )
  }

  /** The latest failure's screenshot of a browser check (JPEG, base64), kept a week. */
  setShot(c: Pick<Check, 'project' | 'id'>, at: string, image: string, location = 'server') {
    return this.redis.set(`uptime:shot:${c.project}:${c.id}`, JSON.stringify({ at, image, location }), 'EX', 7 * 86_400)
  }
  async shot(project: string, id: string): Promise<{ at: string; image: string; location?: string } | null> {
    const raw = await this.redis.get(`uptime:shot:${project}:${id}`)
    return raw ? JSON.parse(raw) : null
  }

  async forget(project: string, id: string) {
    const token = await this.redis.get(`uptime:hb-of:${project}:${id}`)
    const m = this.redis.multi().hdel(STATE, `${project}:${id}`).hdel(LAST, `${project}:${id}`).del(`uptime:shot:${project}:${id}`, `uptime:hb-of:${project}:${id}`, `uptime:beat:${project}:${id}`)
    if (token) m.del(`uptime:hb:${token}`)
    await m.exec()
  }
  /**
   * An outage starting or ending, in the alert history under "uptime:<check>": incidents, their timelines and
   * reviews, and the weekly report read it as they read alert rules'.
   */
  recordOutage(c: Pick<Check, 'project' | 'id'>, state: 'firing' | 'ok', message: string) {
    return this.insert('alert_events', [{ project_id: c.project, rule_id: `uptime:${c.id}`, at: chTime(Date.now()), state, value: null, message }])
  }

  /**
   * Results as a series, per bucket: a statistic of how long they took (passing probes only), the share that
   * failed, or a browser check's vitals. Probes from each place, outside planned maintenance.
   */
  series(project: string, ids: string[] | null, q: UptimeQuery, w: { from: number; to: number }, step: number) {
    const column = q.measure === 'duration_ms' ? 'duration_ms' : q.measure
    const keep = q.measure === 'duration_ms' ? 'ok AND duration_ms > 0' : `${column} IS NOT NULL`
    const stat = { avg: `avgIf(${column}, ${keep})`, p50: `quantileIf(0.5)(${column}, ${keep})`, p95: `quantileIf(0.95)(${column}, ${keep})`, max: `maxIf(${column}, ${keep})` }[q.stat]
    const value = q.measure === 'failed_share' ? 'countIf(NOT ok) / count()' : stat
    const label = q.group_by === 'check' ? 'check_id' : q.group_by === 'location' ? 'location' : `''`
    return this.rows<{ bucket: number; label: string; v: number | null; n: number }>(
      `SELECT toUnixTimestamp(toStartOfInterval(at, toIntervalSecond({step:UInt32}))) AS bucket, ${label} AS label, ${value} AS v, count() AS n
       FROM uptime_results
       WHERE project_id = {project:String} AND at >= fromUnixTimestamp64Milli({from:Int64}) AND at < fromUnixTimestamp64Milli({to:Int64})
         AND ${PROBES} AND NOT maintenance ${ids ? 'AND check_id IN {ids:Array(String)}' : ''}
       GROUP BY bucket, label ORDER BY bucket`,
      { project, from: w.from, to: w.to, step, ids: ids ?? [] },
    )
  }

  // ---------- heartbeats: a token per check, pointing at it, and the last ping (and run start) ----------

  async heartbeatToken(c: Pick<Check, 'project' | 'id'>) {
    const existing = await this.redis.get(`uptime:hb-of:${c.project}:${c.id}`)
    if (existing) return existing
    const token = randomBytes(18).toString('base64url')
    await this.redis.multi().set(`uptime:hb:${token}`, `${c.project}:${c.id}`).set(`uptime:hb-of:${c.project}:${c.id}`, token).exec()
    return token
  }
  async heartbeatOf(token: string): Promise<{ project: string; id: string } | null> {
    const v = await this.redis.get(`uptime:hb:${token}`)
    if (!v) return null
    const [project, id] = v.split(':')
    return { project: project!, id: id! }
  }
  /** The last ping's time and the open run's start, in ms; 0 when there is none. */
  async beats(checks: Pick<Check, 'project' | 'id'>[]): Promise<{ at: number; started: number }[]> {
    if (!checks.length) return []
    const rows = await Promise.all(checks.map((c) => this.redis.hmget(`uptime:beat:${c.project}:${c.id}`, 'at', 'started')))
    return rows.map(([at, started]) => ({ at: Number(at ?? 0), started: Number(started ?? 0) }))
  }
  /** True for the first call in each `ms` per check: pings faster than that are answered but not recorded. */
  async beatAllowed(c: Pick<Check, 'project' | 'id'>, ms: number) {
    return (await this.redis.set(`uptime:beat-gate:${c.project}:${c.id}`, '1', 'PX', ms, 'NX')) === 'OK'
  }
  setBeat(c: Pick<Check, 'project' | 'id'>, fields: { at?: number; started?: number }) {
    return this.redis.hset(`uptime:beat:${c.project}:${c.id}`, Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v)])))
  }
  async lastRuns(checks: Check[]): Promise<number[]> {
    if (!checks.length) return []
    return (await this.redis.hmget(LAST, ...checks.map((c) => `${c.project}:${c.id}`))).map((v) => Number(v ?? 0))
  }
  markRun(checks: Check[], at: number) {
    if (!checks.length) return
    return this.redis.hset(LAST, Object.fromEntries(checks.map((c) => [`${c.project}:${c.id}`, String(at)])))
  }
  // ---------- probe agents' locations: a hash per project, and each token's hash pointing at its location ----------

  async locations(project: string): Promise<ProbeLocation[]> {
    return Object.values(await this.redis.hgetall(`uptime:locations:${project}`)).map((v) => JSON.parse(v) as ProbeLocation)
  }
  async saveLocation(project: string, loc: ProbeLocation, tokenDigest?: string) {
    const m = this.redis.multi().hset(`uptime:locations:${project}`, loc.id, JSON.stringify(loc))
    if (tokenDigest) m.set(`uptime:probe:${tokenDigest}`, `${project}:${loc.id}`).set(`uptime:probe-of:${project}:${loc.id}`, tokenDigest)
    await m.exec()
  }
  async removeLocation(project: string, id: string) {
    const digest = await this.redis.get(`uptime:probe-of:${project}:${id}`)
    const m = this.redis.multi().hdel(`uptime:locations:${project}`, id).del(`uptime:probe-of:${project}:${id}`)
    if (digest) m.del(`uptime:probe:${digest}`)
    await m.exec()
  }
  /** The project and location a probe token belongs to. */
  async probeToken(digest: string): Promise<{ project: string; location: string } | null> {
    const v = await this.redis.get(`uptime:probe:${digest}`)
    if (!v) return null
    const i = v.indexOf(':')
    return { project: v.slice(0, i), location: v.slice(i + 1) }
  }

  /** The latest probe from each location of a check. */
  byLocation(project: string, id: string) {
    return this.rows<{ location: string; at: string; ok: boolean; status: number; duration_ms: number; error: string; avg_ms: number; n: number; failed: number }>(
      `SELECT location, formatDateTime(max(at), '%FT%T.%fZ', 'UTC') AS at, argMax(ok, at) AS ok, argMax(status, at) AS status, argMax(duration_ms, at) AS duration_ms,
              argMax(error, at) AS error, avgIf(duration_ms, ok AND duration_ms > 0) AS avg_ms, count() AS n, countIf(NOT ok) AS failed
       FROM uptime_results WHERE project_id = {project:String} AND check_id = {id:String} AND at > now() - INTERVAL 1 DAY AND ${PROBES}
       GROUP BY location ORDER BY location`,
      { project, id },
    )
  }

  /** True for the one replica that runs checks in this tick. */
  async lock(seconds: number) {
    return (await this.redis.set('uptime:lock', String(process.pid), 'EX', Math.max(1, seconds), 'NX')) === 'OK'
  }
}

type Timed = { timings?: { ttfb_ms: number | null; lcp_ms: number | null; cls: number | null; load_ms: number | null } | null }
const vitalsOf = (r: object) => {
  const t = (r as Timed).timings
  return { ttfb_ms: t?.ttfb_ms ?? null, lcp_ms: t?.lcp_ms ?? null, cls: t?.cls ?? null, load_ms: t?.load_ms ?? null }
}
