// Deployments: versions as spans report them (first seen), deploys CI reported, and each one's before and after.
import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import type { Window } from '../../lib/http.ts'
import { Repository } from '../../../shared/di.ts'
import { ENTRY } from '../traces/repository.ts'

export type Reported = { service: string; version: string; at: string; environment: string; commit_sha: string; url: string; description: string }

@Repository(DB)
export class DeploymentRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0, prefer_column_name_to_alias: 1 })
  }

  /**
   * Each service's versions in the window, with when each was first and last seen, from entry spans.
   * ponytail: reads the window's spans by service; fine for days, a version-first-seen table if weeks get slow.
   */
  seen(project: string, w: Window) {
    return this.rows<{ service: string; version: string; first: string; last: string; n: number }>(
      `SELECT service, resource['service.version'] AS version, formatDateTime(min(timestamp), '%FT%T.%fZ', 'UTC') AS first,
              formatDateTime(max(timestamp), '%FT%T.%fZ', 'UTC') AS last, count() AS n
       FROM spans
       WHERE project_id = {project:String} AND ${ENTRY} AND resource['service.version'] != ''
         AND timestamp >= fromUnixTimestamp64Milli({from:Int64}) AND timestamp < fromUnixTimestamp64Milli({to:Int64})
       GROUP BY service, version ORDER BY min(timestamp) DESC LIMIT 500`,
      { project, from: w.from, to: w.to },
    )
  }

  reported(project: string, w: Window) {
    return this.rows<Reported>(
      `SELECT service, version, formatDateTime(at, '%FT%T.%fZ', 'UTC') AS at, environment, commit_sha, url, description
       FROM deployments FINAL
       WHERE project_id = {project:String} AND at >= fromUnixTimestamp64Milli({from:Int64}) AND at < fromUnixTimestamp64Milli({to:Int64})
       ORDER BY at DESC LIMIT 500`,
      { project, from: w.from, to: w.to },
    )
  }

  report(project: string, d: Omit<Reported, 'at'> & { at: number }) {
    return this.insert('deployments', [{ project_id: project, ...d, at: chTime(d.at), reported_at: chTime(Date.now()) }])
  }

  /** A service's entry calls, errors and p95 in [from, to), from the per-minute rollup. */
  async window(project: string, service: string, from: number, to: number) {
    const [r] = await this.rows<{ calls: number; errors: number; p95: number | null }>(
      `SELECT sum(calls) AS calls, sum(errors) AS errors, quantilesTDigestMerge(0.5, 0.9, 0.95, 0.99)(duration)[3] / 1e6 AS p95
       FROM span_metrics_1m
       WHERE project_id = {project:String} AND service = {service:String} AND ${ENTRY}
         AND minute >= toDateTime({from:Int64} / 1000) AND minute < toDateTime({to:Int64} / 1000)`,
      { project, service, from, to },
    )
    const calls = Number(r?.calls ?? 0)
    return { calls, errors: Number(r?.errors ?? 0), p95_ms: calls && r?.p95 != null && Number.isFinite(Number(r.p95)) ? Math.round(Number(r.p95) * 10) / 10 : null }
  }
}
