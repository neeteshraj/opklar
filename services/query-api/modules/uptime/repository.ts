// Uptime checks and their results in ClickHouse; each check's state, when it last ran, and the runner's
// lock in Redis.
import type { Redis } from 'ioredis'
import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB, REDIS } from '../../lib/core.ts'
import type { ProbeResult } from '../../lib/probe.ts'
import { Repository } from '../../../shared/di.ts'
import type { Check, CheckSpec, CheckState } from './schema.ts'

const STATE = 'uptime:state'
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
  save(project: string, id: string, spec: CheckSpec, deleted = false) {
    return this.insert('uptime_checks', [{ project_id: project, id, spec: JSON.stringify(spec), updated_at: chTime(Date.now()), deleted }])
  }

  record(results: { check: Check; result: ProbeResult; at: number }[]) {
    if (!results.length) return
    return this.insert(
      'uptime_results',
      results.map(({ check, result, at }) => ({
        project_id: check.project,
        check_id: check.id,
        at: chTime(at),
        ok: result.ok,
        status: result.status,
        duration_ms: result.duration_ms,
        error: result.error,
        cert_expires_at: result.cert_expires_at ? result.cert_expires_at.replace('T', ' ').slice(0, 19) : null,
      })),
    )
  }

  /** Per check: availability and response time over the last day, week and month, and the latest certificate expiry. */
  summary(project: string, ids: string[]) {
    return this.rows<{ check_id: string; day_ok: number; day_n: number; week_ok: number; week_n: number; month_ok: number; month_n: number; avg_ms: number; p95_ms: number; cert: string | null }>(
      `SELECT check_id,
              countIf(ok AND at > now() - INTERVAL 1 DAY) AS day_ok, countIf(at > now() - INTERVAL 1 DAY) AS day_n,
              countIf(ok AND at > now() - INTERVAL 7 DAY) AS week_ok, countIf(at > now() - INTERVAL 7 DAY) AS week_n,
              countIf(ok) AS month_ok, count() AS month_n,
              avgIf(duration_ms, ok AND at > now() - INTERVAL 1 DAY) AS avg_ms,
              quantileIf(0.95)(duration_ms, ok AND at > now() - INTERVAL 1 DAY) AS p95_ms,
              formatDateTime(argMax(cert_expires_at, at), '%FT%TZ', 'UTC') AS cert
       FROM uptime_results
       WHERE project_id = {project:String} AND check_id IN {ids:Array(String)} AND at > now() - INTERVAL 30 DAY
       GROUP BY check_id`,
      { project, ids },
    )
  }

  /** The last day in buckets, for each check's bar: probes, failures and mean response time per bucket. */
  bars(project: string, ids: string[], hours: number, buckets: number) {
    return this.rows<{ check_id: string; t: number; n: number; failed: number; avg_ms: number }>(
      `SELECT check_id, toUnixTimestamp(toStartOfInterval(at, toIntervalSecond({step:UInt32}))) AS t, count() AS n, countIf(NOT ok) AS failed, avgIf(duration_ms, ok) AS avg_ms
       FROM uptime_results
       WHERE project_id = {project:String} AND check_id IN {ids:Array(String)} AND at > now() - toIntervalHour({hours:UInt32})
       GROUP BY check_id, t ORDER BY t`,
      { project, ids, hours, step: Math.max(60, Math.floor((hours * 3600) / buckets)) },
    )
  }

  /** The latest probes of one check, newest first. */
  recent(project: string, id: string, limit: number) {
    return this.rows<{ at: string; ok: boolean; status: number; duration_ms: number; error: string }>(
      `SELECT formatDateTime(at, '%FT%T.%fZ', 'UTC') AS at, ok, status, duration_ms, error FROM uptime_results
       WHERE project_id = {project:String} AND check_id = {id:String} ORDER BY at DESC LIMIT {limit:UInt32}`,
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
  async forget(project: string, id: string) {
    await this.redis.multi().hdel(STATE, `${project}:${id}`).hdel(LAST, `${project}:${id}`).exec()
  }
  async lastRuns(checks: Check[]): Promise<number[]> {
    if (!checks.length) return []
    return (await this.redis.hmget(LAST, ...checks.map((c) => `${c.project}:${c.id}`))).map((v) => Number(v ?? 0))
  }
  markRun(checks: Check[], at: number) {
    if (!checks.length) return
    return this.redis.hset(LAST, Object.fromEntries(checks.map((c) => [`${c.project}:${c.id}`, String(at)])))
  }
  /** True for the one replica that runs checks in this tick. */
  async lock(seconds: number) {
    return (await this.redis.set('uptime:lock', String(process.pid), 'EX', Math.max(1, seconds), 'NX')) === 'OK'
  }
}
