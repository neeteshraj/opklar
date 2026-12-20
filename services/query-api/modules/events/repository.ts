// Product events aggregated: counts, uniques and numeric properties, over time and by a property.
import type { Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { INTERVALS, MEASURES, type StatsQuery } from './schema.ts'

@Repository(DB)
export class EventStatsRepository extends BaseRepository {
  constructor(db: Db) {
    // Copies of an event share its timestamp, so they are always in the same monthly partition.
    super(db, { max_execution_time: 10, do_not_merge_across_partitions_select_final: 1 })
  }

  // ponytail: scans raw events, with FINAL so redelivered copies are not counted. Add a rollup per
  // event name if one project's busiest event outgrows the 10 s limit.
  stats(project: string, q: StatsQuery) {
    const params: Record<string, unknown> = {
      project,
      event: q.event_name,
      from: q.from / 1000,
      to: q.to / 1000,
      property: q.property,
      group: q.group_by,
      limit: q.limit,
    }
    const conditions = q.where.map((w, i) => {
      const colon = w.indexOf(':')
      params[`key${i}`] = w.slice(0, colon)
      params[`value${i}`] = w.slice(colon + 1)
      return ` AND JSONExtract(properties, {key${i}:String}, 'Nullable(String)') = {value${i}:String}`
    })
    const measure =
      q.measure === 'unique' && q.property ? `uniqExact(JSONExtract(properties, {property:String}, 'Nullable(String)'))` : MEASURES[q.measure]
    const dimensions = [
      ...(q.interval ? [`formatDateTime(${INTERVALS[q.interval].sql}, '%FT%TZ', 'UTC') AS time`] : []),
      // "$event" splits by event name; anything else is a property key.
      ...(q.group_by === '$event'
        ? ['toNullable(toString(event_name)) AS group']
        : q.group_by
          ? [`JSONExtract(properties, {group:String}, 'Nullable(String)') AS group`]
          : []),
    ]
    const keys = [...(q.interval ? ['time'] : []), ...(q.group_by ? ['group'] : [])]
    return this.rows(
      `SELECT ${[...dimensions, `toFloat64(${measure}) AS value`].join(', ')}
       FROM raw_events FINAL
       WHERE project_id = {project:String}${q.event_name ? ' AND event_name = {event:String}' : ''}
         AND timestamp >= toDateTime64({from:Float64}, 3, 'UTC') AND timestamp < toDateTime64({to:Float64}, 3, 'UTC')${conditions.join('')}
       ${keys.length ? `GROUP BY ${keys.join(', ')}` : ''}
       ORDER BY ${q.interval ? 'time, ' : ''}value DESC NULLS LAST${q.group_by ? ', group' : ''}
       ${q.group_by ? `LIMIT {limit:UInt32}${q.interval ? ' BY time' : ''}` : ''}`,
      params,
    ).catch((err: { code?: unknown }) => {
      throw String(err.code) === '159' ? fail(503, 'query took longer than 10 s; use a shorter range') : err
    })
  }
}
