// The values an attribute takes in a project's telemetry, for filters such as dashboard variables.
import { between, type Db, namesOf, windowParams } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import type { Window } from '../../lib/http.ts'

type Value = { value: string; n: number }

@Repository(DB)
export class AttributeRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 15, output_format_json_quote_64bit_integers: 0 })
  }

  /** The commonest values of `key` across spans, logs and metric resources, record or resource attributes alike. */
  values(project: string, key: string, w: Window, limit: number) {
    const names = Object.fromEntries(namesOf(key).map((k, i) => [`k${i}`, k]))
    const params = { project, ...names, limit, ...windowParams(w) }
    const scope = `project_id = {project:String} AND ${between('timestamp')}`
    // service.name lives in its own column on spans and logs; everything else in the maps.
    if (key === 'service' || key === 'service.name') {
      return this.rows<Value>(
        `SELECT value, sum(n) AS n FROM (
           SELECT service AS value, count() AS n FROM spans WHERE ${scope} GROUP BY value
           UNION ALL SELECT service AS value, count() AS n FROM logs WHERE ${scope} GROUP BY value
         ) WHERE value != '' GROUP BY value ORDER BY n DESC LIMIT {limit:UInt16}`,
        params,
      )
    }
    // Each lookup written out: over an array of names every row's whole map would be copied for each.
    const each = (of: (map: string, name: string) => string) => ['resource', 'attributes'].flatMap((m) => Object.keys(names).map((k) => of(m, `{${k}:String}`)))
    const from = (table: string) =>
      `SELECT v AS value, count() AS n FROM (SELECT arrayJoin(arrayDistinct([${each((m, k) => `${m}[${k}]`).join(', ')}])) AS v FROM ${table}
         WHERE ${scope} AND (${each((m, k) => `mapContains(${m}, ${k})`).join(' OR ')})) WHERE v != '' GROUP BY value`
    return this.rows<Value>(
      `SELECT value, sum(n) AS n FROM (
         ${from('spans')}
         UNION ALL ${from('logs')}
         UNION ALL ${from('metric_points')}
       ) GROUP BY value ORDER BY n DESC LIMIT {limit:UInt16}`,
      params,
    )
  }
}
