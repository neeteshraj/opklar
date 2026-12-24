// Spans and the per-minute span metrics: services, operations, dependencies, search, one trace, the map.
import { attributeFilters, between, chTime, stepOf, urlHost, type Db, windowParams } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import type { Window } from '../../lib/http.ts'
import { PROVIDER } from '../llm/repository.ts'
import type { CompareQuery, SearchQuery, SeriesQuery, ServiceSettings } from './schema.ts'

/** Spans that callers see: a service's entry points. */
export const ENTRY = "kind IN ('server', 'consumer')"
const QUANTILES = 'quantilesTDigestMerge(0.5, 0.9, 0.95, 0.99)'
/** What a span spoke: a broker, an RPC system (gRPC and others), a database, or HTTP. '' when it says nothing. */
export const PROTOCOL = `multiIf(attributes['messaging.system'] != '', 'messaging', attributes['rpc.system'] = 'grpc', 'grpc', attributes['rpc.system'] != '', 'rpc',
  db_system != '', 'db', http_method != '' OR mapContains(attributes, 'http.request.method') OR mapContains(attributes, 'http.method'), 'http', '')`
/** Which broker, RPC system or database, when the protocol has one. */
export const PROTOCOL_SYSTEM = `multiIf(attributes['messaging.system'] != '', attributes['messaging.system'], attributes['rpc.system'] != '', attributes['rpc.system'], db_system)`

/** Whom a client span called, for a coalesce: the peer service if instrumented, else the host it names or its URL does, else a language model's provider. */
export const CALLED = `nullIf(peer_service, ''), nullIf(attributes['server.address'], ''), nullIf(attributes['net.peer.name'], ''),
  nullIf(${urlHost("attributes['url.full']")}, ''), nullIf(${urlHost("attributes['http.url']")}, ''), nullIf(${PROVIDER}, '')`

/** Apdex counts: requests, those within T (satisfied) and those within 4T (tolerating). Failed requests are neither. */
export type ApdexCounts = { n: number; sat: number; tol: number }
const apdexCounts = (when = '1') =>
  `countIf(${when}) AS n, countIf(${when} AND status_code != 2 AND duration_ns <= t) AS sat, countIf(${when} AND status_code != 2 AND duration_ns > t AND duration_ns <= 4 * t) AS tol`

type EdgeRow = { source: string; target: string; calls: number; errors: number; p95: number }
export type NodeFacts = {
  service: string
  language: string
  scopes: string[]
  namespaces: string[]
  k8s_nodes: string[]
  cluster: string
  deployment: string
  pods: number
  instances: number
  envoy: number
  gateway_keys: number
}

@Repository(DB)
export class TraceRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 20, prefer_column_name_to_alias: 1, output_format_json_quote_64bit_integers: 0 })
  }

  /** Per service: entry-span and all-span calls, errors and quantiles. */
  services(project: string, w: Window) {
    return this.rows(
      `SELECT service,
              sumIf(calls, e) AS entry_calls, sumIf(errors, e) AS entry_errors, ${QUANTILES.replace('Merge', 'MergeIf')}(duration, e) AS entry_q,
              sum(calls) AS all_calls, sum(errors) AS all_errors, ${QUANTILES}(duration) AS all_q
       FROM (SELECT *, ${ENTRY} AS e FROM span_metrics_1m
             WHERE project_id = {project:String} AND minute >= toDateTime({from:Float64}) AND minute < toDateTime({to:Float64}))
       GROUP BY service ORDER BY all_calls DESC LIMIT 500`,
      { project, ...windowParams(w) },
    )
  }

  /** One service over the whole range and over time (entry spans when it has any), and per operation. */
  async service(project: string, service: string, w: Window, step: number) {
    const params = { project, service, step, ...windowParams(w) }
    const scope = `project_id = {project:String} AND service = {service:String} AND minute >= toDateTime({from:Float64}) AND minute < toDateTime({to:Float64})`
    // The percentiles of the whole range too: those of its parts cannot be averaged into them.
    const [whole] = await this.rows<{ entries: number; entry_q: number[]; all_q: number[] }>(
      `SELECT countIf(e) AS entries, ${QUANTILES.replace('Merge', 'MergeIf')}(duration, e) AS entry_q, ${QUANTILES}(duration) AS all_q
       FROM (SELECT *, ${ENTRY} AS e FROM span_metrics_1m WHERE ${scope})`,
      params,
    )
    const entry = !!whole?.entries
    const kindFilter = entry ? ` AND ${ENTRY}` : ''
    const [series, operations, spoke] = await Promise.all([
      this.rows(
        `SELECT formatDateTime(toStartOfInterval(minute, toIntervalSecond({step:UInt32})), '%FT%TZ', 'UTC') AS time,
                sum(calls) AS n, sum(errors) AS failed, ${QUANTILES}(duration) AS q
         FROM span_metrics_1m WHERE ${scope}${kindFilter} GROUP BY time ORDER BY time`,
        params,
      ),
      this.rows(
        // Aliases differ from column names: this client prefers columns, so ORDER BY calls would mean the raw column.
        `SELECT name, any(kind) AS span_kind, sum(calls) AS n, sum(errors) AS failed, ${QUANTILES}(duration) AS q
         FROM span_metrics_1m WHERE ${scope} GROUP BY name ORDER BY n DESC LIMIT 200`,
        params,
      ),
      // What each operation spoke (gRPC, a broker, a database...): the rollup keeps no attributes, so read the
      // newest raw spans, the last 15 minutes of the window.
      this.rows<{ name: string; protocol: string; system: string }>(
        `SELECT name, any(${PROTOCOL}) AS protocol, any(${PROTOCOL_SYSTEM}) AS system FROM spans
         WHERE project_id = {project:String} AND service = {service:String}
           AND timestamp >= toDateTime64(greatest({from:Float64}, {to:Float64} - 900), 9, 'UTC') AND timestamp < toDateTime64({to:Float64}, 9, 'UTC')
         GROUP BY name LIMIT 500`,
        params,
      ),
    ])
    return { series, operations, spoke, entry, q: (entry ? whole?.entry_q : whole?.all_q) ?? [] }
  }

  /**
   * How often each attribute value (span, resource, plus service and operation) appears among the selected
   * spans and among the rest, over the latest `sample` matching spans. Values seen fewer than three times,
   * such as ids, are left out.
   */
  async compare(project: string, q: CompareQuery, w: Window, sample: number) {
    const params: Record<string, unknown> = { project, ...windowParams(w), slow: Math.round((q.slow_ms ?? 0) * 1e6), sample }
    const where = [`project_id = {project:String}`, between('timestamp'), ...attributeFilters(q.where, params)]
    if (q.service?.length) {
      where.push('service IN {services:Array(String)}')
      params.services = q.service
    }
    if (q.operation) {
      where.push('name = {operation:String}')
      params.operation = q.operation
    }
    const selected = q.by === 'errors' ? 'status_code = 2' : 'duration_ns >= {slow:UInt64}'
    const latest = `SELECT ${selected} AS sel, attributes, resource, service, name FROM spans WHERE ${where.join(' AND ')} ORDER BY timestamp DESC LIMIT {sample:UInt32}`
    const [values, [totals]] = await Promise.all([
      this.rows<{ k: string; v: string; s: number; b: number }>(
        `SELECT kv.1 AS k, kv.2 AS v, countIf(sel) AS s, countIf(NOT sel) AS b
         FROM (
           SELECT sel, arrayConcat(
                    arrayMap((k, v) -> (toString(k), v), mapKeys(attributes), mapValues(attributes)),
                    arrayMap((k, v) -> (toString(k), v), mapKeys(resource), mapValues(resource)),
                    [('service', toString(service)), ('operation', toString(name))]) AS kvs
           FROM (${latest})
         )
         ARRAY JOIN kvs AS kv
         -- The service under other names says nothing the service itself does not.
         WHERE length(kv.2) BETWEEN 1 AND 200 AND kv.1 NOT IN ('service.name', 'otel.scope.name', 'otel.scope.version')
         GROUP BY k, v HAVING s + b >= 3
         ORDER BY s DESC LIMIT 5000`,
        params,
      ),
      this.rows<{ s: number; b: number }>(`SELECT countIf(sel) AS s, countIf(NOT sel) AS b FROM (${latest})`, params),
    ])
    return { values, selected: totals?.s ?? 0, rest: totals?.b ?? 0 }
  }

  /**
   * One service per release (the resource's service.version): traffic, failures, latency and when each
   * version was seen, from its entry spans when it has any, so a canary can be held against the rest.
   */
  versions(project: string, service: string, w: Window) {
    return this.rows<{ version: string; n: number; failed: number; q: number[]; first: string; last: string }>(
      `SELECT resource['service.version'] AS version, count() AS n, countIf(status_code = 2) AS failed,
              quantilesTDigest(0.5, 0.95, 0.99)(duration_ns) AS q,
              formatDateTime(min(timestamp), '%FT%TZ', 'UTC') AS first, formatDateTime(max(timestamp), '%FT%TZ', 'UTC') AS last
       FROM spans
       WHERE project_id = {project:String} AND service = {service:String} AND ${between('timestamp')}
         AND (${ENTRY} OR NOT (SELECT count() > 0 FROM span_metrics_1m
                WHERE project_id = {project:String} AND service = {service:String} AND ${ENTRY}
                  AND minute >= toDateTime({from:Float64}) AND minute < toDateTime({to:Float64})))
       GROUP BY version ORDER BY last DESC LIMIT 50`,
      { project, service, ...windowParams(w) },
    )
  }

  /** When each of these versions was first seen at all: a range tells only when it was first seen in it. */
  firstSeen(project: string, service: string, versions: string[]) {
    return this.rows<{ version: string; first: string }>(
      `SELECT version, formatDateTime(min(first_seen), '%FT%TZ', 'UTC') AS first FROM service_versions
       WHERE project_id = {project:String} AND service = {service:String} AND version IN {versions:Array(String)} GROUP BY version`,
      { project, service, versions },
    )
  }

  /** What a service calls, from its client spans: endpoints by host or peer service, databases by operation and table. */
  dependencies(project: string, service: string, w: Window) {
    const params = { project, service, ...windowParams(w) }
    const scope = `project_id = {project:String} AND service = {service:String} AND kind IN ('client', 'producer') AND ${between('timestamp')}`
    const stats = `count() AS n, countIf(status_code = 2) AS failed, quantiles(0.5, 0.95, 0.99)(duration_ns) AS q`
    return Promise.all([
      this.rows(
        `SELECT coalesce(${CALLED}, 'unknown') AS target, ${stats}
         FROM spans WHERE ${scope} AND db_system = ''
         GROUP BY target ORDER BY n DESC LIMIT 200`,
        params,
      ),
      this.rows(
        `SELECT db_system AS system,
                coalesce(nullIf(attributes['db.operation.name'], ''), nullIf(attributes['db.operation'], ''), name) AS operation,
                coalesce(nullIf(attributes['db.collection.name'], ''), attributes['db.sql.table']) AS collection,
                ${stats}
         FROM spans WHERE ${scope} AND db_system != ''
         GROUP BY system, operation, collection ORDER BY n DESC LIMIT 200`,
        params,
      ),
    ])
  }

  /** Matching spans, newest first, and a summary of all of them. By default trace roots: one row per request. */
  async search(project: string, q: SearchQuery, w: Window) {
    const params: Record<string, unknown> = { project, ...windowParams(w), limit: q.limit }
    const scope = [`project_id = {project:String}`, between('timestamp')]
    // What the user is looking for: spans of this service, with this status, these attributes...
    const match: string[] = []
    if (q.service?.length) {
      match.push('service IN {services:Array(String)}')
      params.services = q.service
    }
    if (q.operation) {
      match.push('name = {operation:String}')
      params.operation = q.operation
    }
    if (q.status) match.push(q.status === 'error' ? 'status_code = 2' : 'status_code != 2')
    // What the span spoke: in roots mode, the requests that went through a gRPC call, a broker, a database...
    if (q.protocol) {
      match.push(`${PROTOCOL} = {protocol:String}`)
      params.protocol = q.protocol
    }
    match.push(...attributeFilters(q.where, params))
    // ...and how long the listed span took: the request itself in roots mode.
    const timing: string[] = []
    if (q.min_ms !== undefined) {
      timing.push('duration_ns >= {min:UInt64}')
      params.min = Math.round(q.min_ms * 1e6)
    }
    if (q.max_ms !== undefined) {
      timing.push('duration_ns <= {max:UInt64}')
      params.max = Math.round(q.max_ms * 1e6)
    }
    let conditions: string[]
    if (q.trace_id) {
      params.trace = q.trace_id.toLowerCase()
      conditions = [...scope, 'trace_id = {trace:String}', ...match, ...timing]
    } else if (q.root === 'true') {
      // The root span of every trace that contains a matching span, so filtering by a downstream
      // service ("payment errors") finds the requests that went through it.
      conditions = [...scope, "parent_span_id = ''", ...timing]
      if (match.length) conditions.push(`trace_id IN (SELECT trace_id FROM spans WHERE ${[...scope, ...match].join(' AND ')})`)
    } else {
      conditions = [...scope, ...match, ...timing]
    }
    const where = conditions.join(' AND ')
    const [spans, [summary]] = await Promise.all([
      this.rows(
        `SELECT trace_id, span_id, service, name, kind, formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS timestamp,
                duration_ns, status_code, status_message, http_method, http_route, http_status_code, ${PROTOCOL} AS protocol, ${PROTOCOL_SYSTEM} AS system
         FROM spans WHERE ${where} ORDER BY timestamp DESC LIMIT {limit:UInt32}`,
        params,
      ),
      this.rows(
        `SELECT count() AS total, countIf(status_code = 2) AS errors,
                quantiles(0.5, 0.95, 0.99)(duration_ns) AS q, max(duration_ns) AS max
         FROM spans WHERE ${where}`,
        params,
      ),
    ])
    // How long the matching requests took, in ten buckets per power of ten (from 1 ms up), for the histogram.
    const histogram = await this.rows<{ b: number; n: number; failed: number }>(
      `SELECT toInt32(floor(log10(greatest(duration_ns, 100000) / 1e6) * 10)) AS b, count() AS n, countIf(status_code = 2) AS failed
       FROM spans WHERE ${where} GROUP BY b ORDER BY b`,
      params,
    )
    // The size of each listed request: its spans, the services it went through, the spans that failed.
    const ids = [...new Set(spans.map((s) => s.trace_id as string))]
    const sizes = ids.length
      ? await this.rows<{ trace_id: string; n: number; services: number; failed: number }>(
          `SELECT trace_id, count() AS n, uniqExact(service) AS services, countIf(status_code = 2) AS failed
           FROM spans WHERE project_id = {project:String} AND ${between('timestamp')} AND trace_id IN {ids:Array(String)}
           GROUP BY trace_id`,
          { ...params, ids },
        )
      : []
    return { spans, summary, histogram, sizes }
  }

  /** Every span of one trace. The bloom filter on trace_id skips the granules that cannot contain it. */
  trace(project: string, trace: string) {
    return this.rows(
      `SELECT span_id, parent_span_id, service, name, kind, formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS timestamp,
              toUnixTimestamp64Nano(timestamp) AS start_ns, duration_ns, status_code, status_message,
              attributes, resource, events, links
       FROM spans FINAL WHERE project_id = {project:String} AND trace_id = {trace:String}
       ORDER BY timestamp LIMIT 10000`,
      { project, trace },
    )
  }

  /**
   * The map's edges. Calls between services (a span whose parent is in another service), with the protocol
   * they spoke; calls to databases and caches; calls to what sends no spans (APIs outside, brokers); and
   * brokers' topics to the services consuming them, so event-driven flows go producer -> topic -> consumer.
   */
  edges(project: string, w: Window) {
    const params = { project, ...windowParams(w) }
    const scope = `project_id = {project:String} AND ${between('timestamp')}`
    const spoke = `kind, ${PROTOCOL} AS proto, ${PROTOCOL_SYSTEM} AS sys, attributes['rpc.service'] AS rpc_service`
    // What a call between services spoke: what the receiving server said, else what the calling client said.
    // Never a database span's: a database call is its own line.
    const said = (side: 'c' | 'p', kinds: string) => `${side}.kind IN (${kinds}) AND ${side}.proto NOT IN ('', 'db')`
    const protocol = `multiIf(${said('c', "'server', 'consumer'")}, c.proto, ${said('p', "'client', 'producer'")}, p.proto, '')`
    const system = `multiIf(${said('c', "'server', 'consumer'")}, c.sys, ${said('p', "'client', 'producer'")}, p.sys, '')`
    return Promise.all([
      this.rows<EdgeRow & { protocol: string; system: string; detail: string }>(
        `SELECT p.service AS source, c.service AS target, ${protocol} AS protocol,
                any(${system}) AS system, any(if(c.rpc_service != '', c.rpc_service, p.rpc_service)) AS detail,
                count() AS calls, countIf(c.status_code = 2) AS errors, quantile(0.95)(c.duration_ns) AS p95
         FROM (SELECT trace_id, parent_span_id, service, status_code, duration_ns, ${spoke} FROM spans WHERE ${scope} AND parent_span_id != '') AS c
         INNER JOIN (SELECT trace_id, span_id, service, ${spoke} FROM spans WHERE ${scope}) AS p
           ON c.trace_id = p.trace_id AND c.parent_span_id = p.span_id
         WHERE p.service != c.service AND c.proto != 'messaging' AND p.proto != 'messaging'
         GROUP BY source, target, protocol`,
        params,
      ),
      // Databases and caches send no spans of their own: a client span with db.system is an edge to one,
      // one node per instance where the span names it (server.address), else one per kind of database.
      this.rows<EdgeRow & { system: string }>(
        `SELECT service AS source, coalesce(nullIf(attributes['server.address'], ''), nullIf(attributes['net.peer.name'], ''), db_system) AS target,
                db_system AS system, count() AS calls, countIf(status_code = 2) AS errors, quantile(0.95)(duration_ns) AS p95
         FROM spans WHERE ${scope} AND kind = 'client' AND db_system != ''
         GROUP BY source, target, system`,
        params,
      ),
      // Calls to what sends no spans: APIs outside, and message brokers. Targets that are services here are
      // already edges above, from their own spans.
      this.rows<EdgeRow & { messaging: string; protocol: string; system: string }>(
        `SELECT service AS source, ${PROTOCOL} AS protocol, any(${PROTOCOL_SYSTEM}) AS system,
                coalesce(nullIf(attributes['messaging.destination.name'], ''), ${CALLED}, '') AS target,
                any(attributes['messaging.system']) AS messaging, count() AS calls, countIf(status_code = 2) AS errors, quantile(0.95)(duration_ns) AS p95
         FROM spans WHERE ${scope} AND kind IN ('client', 'producer') AND db_system = ''
         GROUP BY source, target, protocol
         HAVING target != '' AND target NOT IN (SELECT DISTINCT service FROM spans WHERE ${scope} AND kind IN ('server', 'consumer'))`,
        params,
      ),
      // A broker's topic or queue to each service consuming from it: the consumer's own spans say which.
      this.rows<EdgeRow & { messaging: string }>(
        `SELECT coalesce(nullIf(attributes['messaging.destination.name'], ''), nullIf(attributes['messaging.source.name'], ''), attributes['messaging.system']) AS source,
                service AS target, any(attributes['messaging.system']) AS messaging,
                count() AS calls, countIf(status_code = 2) AS errors, quantile(0.95)(duration_ns) AS p95
         FROM spans WHERE ${scope} AND kind = 'consumer' AND attributes['messaging.system'] != ''
         GROUP BY source, target`,
        params,
      ),
      // What each service is and where it runs, from its resource and instrumentation: for icons, gateways and Kubernetes.
      this.rows<NodeFacts>(
        `SELECT service,
                anyIf(resource['telemetry.sdk.language'], resource['telemetry.sdk.language'] != '') AS language,
                groupUniqArray(10)(attributes['otel.scope.name']) AS scopes,
                groupUniqArrayIf(10)(resource['k8s.namespace.name'], resource['k8s.namespace.name'] != '') AS namespaces,
                groupUniqArrayIf(20)(resource['k8s.node.name'], resource['k8s.node.name'] != '') AS k8s_nodes,
                anyIf(resource['k8s.cluster.name'], resource['k8s.cluster.name'] != '') AS cluster,
                anyIf(resource['k8s.deployment.name'], resource['k8s.deployment.name'] != '') AS deployment,
                uniqExactIf(resource['k8s.pod.name'], resource['k8s.pod.name'] != '') AS pods,
                uniqExact(resource['service.instance.id']) AS instances,
                max(mapContains(attributes, 'upstream_cluster') OR mapContains(attributes, 'envoy.upstream_cluster')) AS envoy,
                max(arrayExists(k -> startsWith(k, 'kong.') OR startsWith(k, 'apisix.') OR startsWith(k, 'traefik.') OR startsWith(k, 'tyk.'), mapKeys(attributes))) AS gateway_keys
         FROM spans WHERE ${scope}
         GROUP BY service`,
        params,
      ),
    ])
  }

  /**
   * Calls, errors and latency quantiles per bucket of `step` seconds, per group. From the per-minute
   * rollup, unless attributes are filtered on: those need the raw spans.
   */
  series(project: string, q: SeriesQuery, w: Window, step: number, origin: number) {
    const params: Record<string, unknown> = { project, step, origin, ...windowParams(w) }
    const raw = !!q.where?.length
    const conditions = ['project_id = {project:String}']
    conditions.push(raw ? between('timestamp') : 'minute >= toDateTime({from:Float64}) AND minute < toDateTime({to:Float64})')
    if (q.kind === 'entry') conditions.push(ENTRY)
    if (q.service?.length) {
      conditions.push('service IN {services:Array(String)}')
      params.services = q.service
    }
    if (q.operation) {
      conditions.push('name = {operation:String}')
      params.operation = q.operation
    }
    if (raw) conditions.push(...attributeFilters(q.where, params))
    const group = q.group_by === 'operation' ? 'name' : q.group_by === 'service' ? 'service' : "''"
    const time = raw ? 'toUnixTimestamp64Milli(timestamp)' : 'toUnixTimestamp(minute) * 1000'
    const stats = raw
      ? 'count() AS n, countIf(status_code = 2) AS failed, quantiles(0.5, 0.9, 0.95, 0.99)(duration_ns) AS q'
      : `sum(calls) AS n, sum(errors) AS failed, ${QUANTILES}(duration) AS q`
    return this.rows<{ bucket: number; label: string; n: number; failed: number; q: number[] }>(
      `SELECT ${stepOf(time)} AS bucket, ${group} AS label, ${stats}
       FROM ${raw ? 'spans' : 'span_metrics_1m'} WHERE ${conditions.join(' AND ')}
       GROUP BY bucket, label ORDER BY bucket`,
      params,
    )
  }

  /** Operations across every service: requests received, errors and quantiles, for the overview's lists. */
  operations(project: string, w: Window, limit: number) {
    return this.rows<{ service: string; name: string; n: number; failed: number; q: number[] }>(
      `SELECT service, name, sum(calls) AS n, sum(errors) AS failed, ${QUANTILES}(duration) AS q
       FROM span_metrics_1m
       WHERE project_id = {project:String} AND ${ENTRY} AND minute >= toDateTime({from:Float64}) AND minute < toDateTime({to:Float64})
       GROUP BY service, name ORDER BY n DESC LIMIT {limit:UInt32}`,
      { project, limit, ...windowParams(w) },
    )
  }

  /** Every service's stored settings in the project. */
  settings(project: string) {
    return this.rows<{ service: string } & ServiceSettings>(
      `SELECT service, apdex_ms, key_operations FROM service_settings FINAL WHERE project_id = {project:String} LIMIT 10000`,
      { project },
    )
  }

  saveSettings(project: string, service: string, s: ServiceSettings) {
    return this.insert('service_settings', [{ project_id: project, service, apdex_ms: s.apdex_ms, key_operations: s.key_operations, updated_at: chTime(Date.now()) }])
  }

  /**
   * Apdex counts per service, for entry spans and for all spans (services without entry spans are measured on
   * all of theirs, as elsewhere). `thresholds` maps a service to its T in ms; others use `fallback`.
   * ponytail: reads raw spans over the whole window; a per-minute duration histogram would make long windows cheap.
   */
  apdexByService(project: string, w: Window, thresholds: Map<string, number>, fallback: number) {
    return this.rows<{ service: string; e_n: number; e_sat: number; e_tol: number } & ApdexCounts>(
      `SELECT service, ${apdexCounts('e').replace('AS n', 'AS e_n').replace('AS sat', 'AS e_sat').replace('AS tol', 'AS e_tol')}, ${apdexCounts()}
       FROM (SELECT service, status_code, duration_ns, ${ENTRY} AS e,
                    transform(service, {names:Array(String)}, {ts:Array(UInt64)}, toUInt64({fallback:UInt64})) AS t
             FROM spans WHERE project_id = {project:String} AND ${between('timestamp')})
       GROUP BY service LIMIT 500`,
      { project, names: [...thresholds.keys()], ts: [...thresholds.values()].map((v) => v * 1e6), fallback: fallback * 1e6, ...windowParams(w) },
    )
  }

  /** One service's Apdex counts over time (entry spans only, when asked) and per operation. */
  async apdexForService(project: string, service: string, w: Window, step: number, thresholdMs: number, entryOnly: boolean) {
    const params = { project, service, step, t: thresholdMs * 1e6, ...windowParams(w) }
    const scope = `project_id = {project:String} AND service = {service:String} AND ${between('timestamp')}`
    const from = `(SELECT name, kind, timestamp, status_code, duration_ns, {t:UInt64} AS t FROM spans WHERE ${scope})`
    const [series, operations] = await Promise.all([
      this.rows<{ time: string } & ApdexCounts>(
        `SELECT formatDateTime(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32})), '%FT%TZ', 'UTC') AS time, ${apdexCounts(entryOnly ? ENTRY : '1')}
         FROM ${from} GROUP BY time ORDER BY time`,
        params,
      ),
      // The busiest names, like the operations list (which shows the top 200 by calls).
      this.rows<{ name: string } & ApdexCounts>(`SELECT name, ${apdexCounts()} FROM ${from} GROUP BY name ORDER BY n DESC LIMIT 1000`, params),
    ])
    return { series, operations }
  }
}
