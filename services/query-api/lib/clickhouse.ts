// ClickHouse access shared by every repository.
import type { ClickHouseClient, ClickHouseSettings } from '@clickhouse/client'

export type Db = ClickHouseClient
export type Rows = <T = Record<string, any>>(query: string, params?: Record<string, unknown>) => Promise<T[]>

/** Runs a query with bound parameters and returns its rows. Each repository picks its own limits. */
export const createRows =
  (db: Db, settings: ClickHouseSettings = {}): Rows =>
  async <T>(query: string, query_params: Record<string, unknown> = {}) =>
    (await db.query({ query, query_params, format: 'JSONEachRow', clickhouse_settings: settings })).json<T>()

export const insert = (db: Db, table: string, values: object[]) => db.insert({ table, values, format: 'JSONEachRow' })

/** A time as ClickHouse reads it in JSONEachRow. A bare number would be taken as seconds, not milliseconds. */
export const chTime = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, -1)
/** SQL: a DateTime64 column or expression as ISO 8601 text. */
export const iso = (expr: string) => `formatDateTime(${expr}, '%FT%T.%fZ', 'UTC')`
/** SQL: `column` within {from} and {to}, given as seconds (Float64) in the parameters. */
export const between = (column: string) => `${column} >= toDateTime64({from:Float64}, 9, 'UTC') AND ${column} < toDateTime64({to:Float64}, 9, 'UTC')`
/** SQL: the start, in seconds, of the step of {step} seconds that `at` (in ms) falls in; steps are counted from {origin} (in ms). */
export const stepOf = (at: string) => `toUInt32(intDiv({origin:Int64} + intDiv(${at} - {origin:Int64}, {step:Int64} * 1000) * {step:Int64} * 1000, 1000))`
/** The host of a URL column. ClickHouse's domain() returns '' for hosts without a dot (catalog, ingestion-api), common inside Docker and Kubernetes. */
export const urlHost = (column: string) => `extract(${column}, '^[A-Za-z][A-Za-z0-9+.-]*://(?:[^@/]*@)?([^:/?#]+)')`
export const windowParams = (w: { from: number; to: number }) => ({ from: w.from / 1000, to: w.to / 1000 })

// Counters only say how high they stand. What happened lies between two points of a series, however far apart
// they came, so a query over metric_points has to read a while before its window: this many seconds at least.
export const BEFORE_SECONDS = 300
const previous = (column: string, first: string) => `lagInFrame(${column}, 1, ${first}) OVER (PARTITION BY series ORDER BY timestamp ROWS BETWEEN 1 PRECEDING AND CURRENT ROW)`
/**
 * SQL: a column at the point before, in its series. A series that began within what is read ({from}, in seconds) had
 * `none` there; of any other's first point nothing is known, so its own value stands for it.
 */
export const before = (column: string, none: string) => previous(column, `if(start_timestamp < timestamp AND start_timestamp >= toDateTime64({from:Float64}, 9, 'UTC'), ${none}, ${column})`)
/** SQL: whether a point is a copy of the one before it. A batch sent twice is stored twice until ClickHouse merges the two. */
export const COPY = `${previous('timestamp', "toDateTime64(0, 9, 'UTC')")} = timestamp`
/** SQL: what a point added to its counter since the one before it. A value that dropped means the counter began again at 0. */
export const added = (column = 'value') => `if(temporality = 'delta' OR ${column} < ${before(column, '0')}, ${column}, ${column} - ${before(column, '0')})`
/** SQL: since when: the point before, or the counter's own start where that is later. */
export const SINCE = `greatest(${before('timestamp', 'start_timestamp')}, if(start_timestamp < timestamp, start_timestamp, toDateTime64(0, 9, 'UTC')))`

// What OpenTelemetry has renamed, and Opklar in its own spans. Services of either age send to one project, so a filter
// on one name finds the other too.
const RENAMED: [was: string, now: string][] = [
  ['db.system', 'db.system.name'],
  ['db.name', 'db.namespace'],
  ['db.operation', 'db.operation.name'],
  ['db.statement', 'db.query.text'],
  ['deployment.environment', 'deployment.environment.name'],
  ['http.method', 'http.request.method'],
  ['http.status_code', 'http.response.status_code'],
  ['http.target', 'url.path'],
  ['http.url', 'url.full'],
  ['http.user_agent', 'user_agent.original'],
  ['messaging.destination', 'messaging.destination.name'],
  ['net.peer.name', 'server.address'],
  ['oriel.accepted', 'opklar.accepted'],
  ['oriel.project', 'opklar.project'],
  ['oriel.source', 'opklar.source'],
]
/** An attribute's key, with the other name it goes by where OpenTelemetry has renamed it. */
export const namesOf = (key: string) => [key, ...RENAMED.flatMap(([was, now]) => (key === was ? [now] : key === now ? [was] : []))]

/** SQL conditions for "key:value" filters on span, log or metric attributes or their resource. */
export function attributeFilters(where: string[] | undefined, params: Record<string, unknown>, prefix = 'k') {
  return (where ?? []).map((cond, i) => {
    const colon = cond.indexOf(':')
    const value = `${prefix}v${i}`
    params[value] = cond.slice(colon + 1)
    const either = namesOf(cond.slice(0, colon)).map((key, j) => {
      const name = `${prefix}${i}_${j}`
      params[name] = key
      return `attributes[{${name}:String}] = {${value}:String} OR resource[{${name}:String}] = {${value}:String}`
    })
    return `(${either.join(' OR ')})`
  })
}
