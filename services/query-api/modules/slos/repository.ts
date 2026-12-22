// SLO definitions, stored like alert rules, and the good and total requests they are measured on.
import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import { ENTRY } from '../traces/repository.ts'
import { type Bucket, LATENCY_THRESHOLDS_MS, type Slo, type SloSpec } from './schema.ts'

@Repository(DB)
export class SloRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 20, output_format_json_quote_64bit_integers: 0 })
  }

  async list(project: string): Promise<Slo[]> {
    const rows = await this.rows<{ id: string; spec: string }>(`SELECT id, spec FROM slos FINAL WHERE project_id = {project:String} AND NOT deleted LIMIT 1000`, { project })
    return rows.map((r) => ({ ...JSON.parse(r.spec), id: r.id }))
  }

  async find(project: string, id: string): Promise<Slo | undefined> {
    const [row] = await this.rows<{ spec: string }>(`SELECT spec FROM slos FINAL WHERE project_id = {project:String} AND id = {id:String} AND NOT deleted`, { project, id })
    return row ? { ...JSON.parse(row.spec), id } : undefined
  }

  async save(project: string, id: string, spec: SloSpec, deleted = false) {
    await this.recordChange('slo', project, id, spec.name, await this.find(project, id), spec, deleted)
    await this.insert('slos', [{ project_id: project, id, spec: JSON.stringify(spec), updated_at: chTime(Date.now()), deleted }])
  }

  /**
   * Total and good requests per `step` seconds. Entry spans (what callers see) when the service has
   * any in the range, else all its spans, as the services list counts them.
   */
  async buckets(project: string, s: SloSpec, from: number, to: number, step: number, multi = false): Promise<Bucket[]> {
    if (s.kind === 'uptime')
      // A check probed from several places is judged on its combined outcome (location '*'), as its availability is.
      return this.rows<Bucket>(
        `SELECT toUnixTimestamp(toStartOfInterval(at, toIntervalSecond({step:UInt32}))) * 1000 AS t, count() AS total, countIf(ok) AS good
         FROM uptime_results
         WHERE project_id = {project:String} AND check_id = {check:String} AND at >= fromUnixTimestamp64Milli({from:Int64}) AND at < fromUnixTimestamp64Milli({to:Int64})
           AND (location = '*') = {multi:Bool} AND NOT maintenance
         GROUP BY t ORDER BY t`,
        { project, check: s.check_id ?? '', from: Math.round(from), to: Math.round(to), step, multi },
      )
    const params = { project, service: s.service, from: from / 1000, to: to / 1000, step, idx: LATENCY_THRESHOLDS_MS.indexOf(s.threshold_ms as never) + 1 }
    const scope = 'project_id = {project:String} AND service = {service:String} AND minute >= toDateTime({from:Float64}) AND minute < toDateTime({to:Float64})'
    const good = s.kind === 'latency' ? 'sumForEachMerge(within)[{idx:UInt8}]' : 'sum(calls) - sum(errors)'
    return this.rows<Bucket>(
      `SELECT toUnixTimestamp(toStartOfInterval(minute, toIntervalSecond({step:UInt32}))) * 1000 AS t, sum(calls) AS total, ${good} AS good
       FROM span_sli_1m
       WHERE ${scope} AND (${ENTRY} OR NOT (SELECT countIf(${ENTRY}) > 0 FROM span_sli_1m WHERE ${scope}))
       GROUP BY t ORDER BY t`,
      params,
    )
  }
}
