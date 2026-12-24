// Deployments: versions as spans report them going out, deploys CI reported, and each one's before and after.
import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import type { Window } from '../../lib/http.ts'
import { Repository } from '../../../shared/di.ts'
import { ENTRY } from '../traces/repository.ts'
import { SETTLE_MS } from './verdict.ts'

/** A version that went out in the window: never seen before in its environment, or back after another had taken its place. Times in ms. */
export type Found = { service: string; environment: string; version: string; at: number; last: number; back: 0 | 1 }
export type Reported = { service: string; version: string; at: string; environment: string; commit_sha: string; url: string; description: string }

/** The time a deploy is judged on, in seconds, and how far around a version's return its share of the calls is read. */
const SETTLE = SETTLE_MS / 1000

@Repository(DB)
export class DeploymentRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0, prefer_column_name_to_alias: 1 })
  }

  /**
   * What went out in the window, from entry spans, in each environment by itself: a version that has run in staging is
   * new in production. Versions never seen before, and old ones that came back, which is what a rollback looks like.
   * Back means away for three minutes or more while others took 20 calls or more, with most
   * of the service's calls before that and again after. So a small canary, two versions side by side, a quiet night
   * and an old instance's last calls are no deploys.
   * ponytail: reads the window's spans of every service with several versions; a rollup by version if that grows slow.
   */
  found(project: string, w: Window) {
    return this.rows<Found>(
      `WITH fromUnixTimestamp64Milli({from:Int64}) AS since, since - INTERVAL ${SETTLE} SECOND AS early, versions AS (
         SELECT service, environment, version, min(first_seen) AS began, max(last_seen) AS ended FROM service_versions
         WHERE project_id = {project:String} AND entry AND version != '' GROUP BY service, environment, version
       )
       SELECT m.service AS service, m.environment AS environment, m.version AS version, nth = 1 AND began >= since AS fresh, NOT fresh AS back,
              toUnixTimestamp64Milli(fresh ? began : first) AS at, toUnixTimestamp64Milli(ended) AS last
       FROM (
         SELECT *, row_number() OVER own AS nth,
                t - lagInFrame(t, 1, toUnixTimestamp(early)) OVER own AS away,
                passed - lagInFrame(passed, 1, 0) OVER own AS others,
                lagInFrame(own_before * 2 > all_before, 1, true) OVER own AS led
         FROM (
           SELECT *, sum(n) OVER (PARTITION BY service, environment ORDER BY t) - sum(n) OVER (PARTITION BY service, environment, version ORDER BY t) AS passed,
                  sum(n) OVER (PARTITION BY service, environment ORDER BY t RANGE BETWEEN ${SETTLE} PRECEDING AND CURRENT ROW) AS all_before,
                  sum(n) OVER (PARTITION BY service, environment, version ORDER BY t RANGE BETWEEN ${SETTLE} PRECEDING AND CURRENT ROW) AS own_before,
                  sum(n) OVER (PARTITION BY service, environment ORDER BY t RANGE BETWEEN CURRENT ROW AND ${SETTLE} FOLLOWING) AS all_after,
                  sum(n) OVER (PARTITION BY service, environment, version ORDER BY t RANGE BETWEEN CURRENT ROW AND ${SETTLE} FOLLOWING) AS own_after
           FROM (
             SELECT service, coalesce(nullIf(resource['deployment.environment.name'], ''), resource['deployment.environment']) AS environment, resource['service.version'] AS version, toUnixTimestamp(toStartOfMinute(timestamp)) AS t, min(timestamp) AS first, toInt64(count()) AS n
             FROM spans
             WHERE project_id = {project:String} AND ${ENTRY} AND resource['service.version'] != '' AND timestamp >= early AND timestamp < fromUnixTimestamp64Milli({to:Int64})
               AND (service, environment) IN (SELECT service, environment FROM versions WHERE ended >= early GROUP BY service, environment HAVING count() > 1 OR max(began) >= since)
             GROUP BY service, environment, version, t
           )
         )
         WINDOW own AS (PARTITION BY service, environment, version ORDER BY t ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
       ) AS m
       LEFT JOIN versions AS v ON v.service = m.service AND v.environment = m.environment AND v.version = m.version
       WHERE first >= since AND (fresh OR (away >= 180 AND others >= 20 AND led AND own_after * 2 > all_after))
       ORDER BY at DESC LIMIT 500`,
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

  /**
   * A service's entry calls, errors and p95 in [from, to), from the per-minute rollup.
   * ponytail: of all its environments, which the rollup does not tell apart; a column there if projects mix them.
   */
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
