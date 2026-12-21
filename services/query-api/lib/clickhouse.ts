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
/** The host of a URL column. ClickHouse's domain() returns '' for hosts without a dot (catalog, ingestion-api), common inside Docker and Kubernetes. */
export const urlHost = (column: string) => `extract(${column}, '^[A-Za-z][A-Za-z0-9+.-]*://(?:[^@/]*@)?([^:/?#]+)')`
export const windowParams = (w: { from: number; to: number }) => ({ from: w.from / 1000, to: w.to / 1000 })

/** SQL conditions for "key:value" filters on span, log or metric attributes or their resource. */
export function attributeFilters(where: string[] | undefined, params: Record<string, unknown>, prefix = 'k') {
  return (where ?? []).map((cond, i) => {
    const colon = cond.indexOf(':')
    params[`${prefix}${i}`] = cond.slice(0, colon)
    params[`${prefix}v${i}`] = cond.slice(colon + 1)
    return `(attributes[{${prefix}${i}:String}] = {${prefix}v${i}:String} OR resource[{${prefix}${i}:String}] = {${prefix}v${i}:String})`
  })
}
