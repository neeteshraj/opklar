// Logs: search with paging and live tail, a histogram by level, and facet counts.
import { attributeFilters, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import type { Filters, ListQuery, SeriesQuery } from './schema.ts'

const INTERVALS = [60, 300, 900, 3600, 4 * 3600, 86_400]
/** How many of the latest matching lines patterns are drawn from: enough to be representative, quick to group. */
export const PATTERN_SAMPLE = 50_000
/**
 * A log line with what varies between occurrences masked: ids, hex, addresses, quoted values and numbers.
 * Lines that differ only there share a pattern.
 */
const PATTERN = [
  ['[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '<uuid>'],
  [String.raw`[\w.+-]+@[\w-]+\.[\w.-]+`, '<email>'],
  [String.raw`\b(0x)?[0-9a-fA-F]*[0-9][0-9a-fA-F]*[a-fA-F][0-9a-fA-F]*\b|\b[0-9a-fA-F]*[a-fA-F][0-9a-fA-F]*[0-9][0-9a-fA-F]*\b`, '<hex>'],
  ['"[^"]*"', '"<str>"'],
  [String.raw`\d+(\.\d+)?`, '<n>'],
].reduce((sql, [re, mask]) => `replaceRegexpAll(${sql}, '${re!.replaceAll('\\', '\\\\')}', '${mask}')`, 'body')

/** WHERE clause and parameters. `skip` leaves out one dimension, so a facet counts every value of itself. */
function whereOf(project: string, f: Filters, skip?: 'service' | 'level') {
  const params: Record<string, unknown> = { project, from: f.from / 1000, to: f.to / 1000 }
  const c = [
    'project_id = {project:String}',
    "timestamp >= toDateTime64({from:Float64}, 9, 'UTC') AND timestamp < toDateTime64({to:Float64}, 9, 'UTC')",
  ]
  if (f.service?.length && skip !== 'service') {
    c.push('service IN {services:Array(String)}')
    params.services = f.service
  }
  if (f.level?.length && skip !== 'level') {
    c.push('level IN {levels:Array(String)}')
    params.levels = f.level
  }
  if (f.q?.trim()) {
    // Each word goes through the token index first; the exact text is then matched on what is left.
    const words = [...new Set(f.q.toLowerCase().match(/[a-z0-9]+/g) ?? [])].slice(0, 8)
    words.forEach((w, i) => {
      c.push(`hasToken(lower(body), {w${i}:String})`)
      params[`w${i}`] = w
    })
    c.push('positionCaseInsensitive(body, {q:String}) > 0')
    params.q = f.q.trim()
  }
  c.push(...attributeFilters(f.where, params))
  if (f.trace_id) {
    c.push('trace_id = {trace:String}')
    params.trace = f.trace_id.toLowerCase()
  }
  if (f.span_id) {
    c.push('span_id = {span:String}')
    params.span = f.span_id.toLowerCase()
  }
  return { where: c.join(' AND '), params }
}

@Repository(DB)
export class LogRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 20, prefer_column_name_to_alias: 1, output_format_json_quote_64bit_integers: 0 })
  }

  /** Newest first. Copies from a resent export share an id; LIMIT 1 BY keeps one. */
  async list(project: string, q: ListQuery) {
    const { where, params } = whereOf(project, q)
    let cursor = ''
    if (q.before) {
      cursor = ' AND toUnixTimestamp64Nano(timestamp) < {before:UInt64}'
      params.before = q.before
    }
    if (q.after) {
      cursor += ' AND toUnixTimestamp64Nano(timestamp) > {after:UInt64}'
      params.after = q.after
    }
    const logs = await this.rows(
      `SELECT id, formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS time, toString(toUnixTimestamp64Nano(timestamp)) AS ns,
              level, severity_text, service, body, trace_id, span_id, event_name, scope, attributes, resource
       FROM logs WHERE ${where}${cursor}
       ORDER BY timestamp ${q.order === 'asc' ? 'ASC' : 'DESC'} LIMIT 1 BY id LIMIT {limit:UInt32}`,
      { ...params, limit: q.limit },
    )
    return {
      logs: logs.map(({ time: t, ...l }) => ({ ...l, timestamp: t })),
      // Pass as "before" for the next page; null when this page was the last.
      next_before: logs.length === q.limit ? logs.at(-1)!.ns : null,
    }
  }

  /** Counts per bucket and level, for the bar chart above the list. */
  async histogram(project: string, f: Filters) {
    const { where, params } = whereOf(project, f)
    const step = INTERVALS.find((s) => (f.to - f.from) / 1000 / s <= 120) ?? 86_400
    const buckets = await this.rows<{ time: string; level: string; n: number }>(
      `SELECT formatDateTime(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32})), '%FT%TZ', 'UTC') AS time,
              level, count() AS n
       FROM logs WHERE ${where} GROUP BY time, level ORDER BY time`,
      { ...params, step },
    )
    return { interval_seconds: step, buckets: buckets.map((b) => ({ time: b.time, level: b.level, count: b.n })) }
  }

  /** How many logs each service and level has under the other filters: the sidebar's numbers. */
  /** Counts by service and level. By record id: a record delivered twice counts once, merged away or not yet. */
  async facets(project: string, f: Filters) {
    const byService = whereOf(project, f, 'service')
    const byLevel = whereOf(project, f, 'level')
    const [services, levels] = await Promise.all([
      this.rows<{ value: string; n: number }>(`SELECT service AS value, uniqExact(id) AS n FROM logs WHERE ${byService.where} GROUP BY value ORDER BY n DESC LIMIT 200`, byService.params),
      this.rows<{ value: string; n: number }>(`SELECT level AS value, uniqExact(id) AS n FROM logs WHERE ${byLevel.where} GROUP BY value ORDER BY n DESC`, byLevel.params),
    ])
    const shape = (r: { value: string; n: number }) => ({ value: r.value, count: r.n })
    return { services: services.map(shape), levels: levels.map(shape) }
  }

  /** The commonest patterns among the latest matching lines, with an example of each. */
  patterns(project: string, f: Filters) {
    const { where, params } = whereOf(project, f)
    return this.rows<{ pattern: string; n: number; level: string; services: string[]; sample: string; first: string; last: string; total: number }>(
      `SELECT ${PATTERN} AS pattern, count() AS n, topK(1)(level)[1] AS level, groupUniqArray(5)(service) AS services, any(body) AS sample,
              formatDateTime(min(timestamp), '%FT%TZ', 'UTC') AS first, formatDateTime(max(timestamp), '%FT%TZ', 'UTC') AS last,
              sum(n) OVER () AS total
       FROM (SELECT body, level, service, timestamp FROM logs WHERE ${where} ORDER BY timestamp DESC LIMIT ${PATTERN_SAMPLE})
       GROUP BY pattern ORDER BY n DESC LIMIT 200`,
      params,
    )
  }

  /** Matching logs per bucket of `step` seconds, per level or service. */
  series(project: string, q: SeriesQuery, step: number) {
    const { where, params } = whereOf(project, q)
    const group = q.group_by ?? "''"
    return this.rows<{ bucket: number; label: string; n: number }>(
      `SELECT toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket, ${group} AS label, count() AS n
       FROM logs WHERE ${where} GROUP BY bucket, label ORDER BY bucket`,
      { ...params, step },
    )
  }
}
