// Kubernetes, from the metrics the OpenTelemetry Collector sends: kubeletstats (node, pod and container usage)
// and k8s_cluster (pod phases, restarts, deployments, node conditions and allocatable resources).
import { added, BEFORE_SECONDS, between, type Db, SINCE, windowParams } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'
import type { Window } from '../../lib/http.ts'

/** Every metric the page reads; older collectors' names beside current ones. */
export const K8S_METRICS = [
  'k8s.node.cpu.usage', 'k8s.node.cpu.utilization', 'k8s.node.memory.working_set', 'k8s.node.memory.usage',
  'k8s.node.filesystem.usage', 'k8s.node.filesystem.capacity',
  'k8s.node.allocatable_cpu', 'k8s.node.allocatable_memory', 'k8s.node.allocatable_pods',
  'k8s.node.condition_ready', 'k8s.node.condition_memory_pressure', 'k8s.node.condition_disk_pressure',
  'k8s.pod.cpu.usage', 'k8s.pod.cpu.utilization', 'k8s.pod.memory.working_set', 'k8s.pod.memory.usage', 'k8s.pod.phase',
  'k8s.container.restarts', 'k8s.container.ready', 'k8s.container.cpu_limit', 'k8s.container.cpu_request', 'k8s.container.memory_limit', 'k8s.container.memory_request',
  'k8s.deployment.desired', 'k8s.deployment.available',
]

export type Latest = { metric: string; cluster: string; node: string; namespace: string; pod: string; deployment: string; container: string; value: number; at: number }

const EVENT_KIND = `coalesce(nullIf(resource['k8s.object.kind'], ''), attributes['k8s.object.kind'])`
const EVENT_OBJECT = `coalesce(nullIf(resource['k8s.object.name'], ''), attributes['k8s.object.name'])`
const EVENT_NAMESPACE = `coalesce(nullIf(attributes['k8s.namespace.name'], ''), resource['k8s.namespace.name'])`

const RESOURCE = `resource['k8s.cluster.name'] AS cluster, resource['k8s.node.name'] AS node, resource['k8s.namespace.name'] AS namespace,
  resource['k8s.pod.name'] AS pod, resource['k8s.deployment.name'] AS deployment, resource['k8s.container.name'] AS container`

const IO = `project_id = {project:String} AND metric IN ('system.network.io', 'system.disk.io') AND ${between('timestamp')}`
const PER_SECOND = `sum(added) / sum(dateDiff('millisecond', since, timestamp) / 1000)`

@Repository(DB)
export class InfraRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 20, output_format_json_quote_64bit_integers: 0 })
  }

  /**
   * The last value of each metric per Kubernetes object in the window. Grouped by the object, not the stored
   * series id, so an object counts once even when its series id changed within the window.
   */
  latest(project: string, w: Window) {
    return this.rows<Latest>(
      `SELECT metric, ${RESOURCE}, argMax(value, timestamp) AS value, toUnixTimestamp(max(timestamp)) AS at
       FROM metric_points
       WHERE project_id = {project:String} AND metric IN {metrics:Array(String)} AND ${between('timestamp')}
       GROUP BY metric, cluster, node, namespace, pod, deployment, container
       LIMIT 200000`,
      { project, metrics: K8S_METRICS, ...windowParams(w) },
    )
  }

  /** CPU and memory per node over time, for the list's trends. */
  nodeTrends(project: string, w: Window, step: number) {
    return this.rows<{ cluster: string; node: string; metric: string; bucket: number; value: number }>(
      `SELECT resource['k8s.cluster.name'] AS cluster, resource['k8s.node.name'] AS node, metric, toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket, avg(value) AS value
       FROM metric_points
       WHERE project_id = {project:String} AND metric IN ('k8s.node.cpu.usage', 'k8s.node.memory.working_set') AND ${between('timestamp')}
       GROUP BY cluster, node, metric, bucket ORDER BY bucket`,
      { project, step, ...windowParams(w) },
    )
  }

  /** One node's or pod's usage over time: CPU and memory, per container for a pod. */
  usage(project: string, w: Window, step: number, of: { node?: string; pod?: string; namespace?: string; cluster?: string }) {
    const pod = !!of.pod
    const metrics = pod ? ['k8s.pod.cpu.usage', 'k8s.pod.memory.working_set', 'container.cpu.usage', 'container.memory.working_set'] : ['k8s.node.cpu.usage', 'k8s.node.memory.working_set', 'k8s.node.filesystem.usage']
    const where = `${pod ? `resource['k8s.pod.name'] = {pod:String} AND resource['k8s.namespace.name'] = {namespace:String}` : `resource['k8s.node.name'] = {node:String}`} AND resource['k8s.cluster.name'] = {cluster:String}`
    return this.rows<{ metric: string; container: string; bucket: number; value: number }>(
      `SELECT metric, resource['k8s.container.name'] AS container, toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket, avg(value) AS value
       FROM metric_points
       WHERE project_id = {project:String} AND metric IN {metrics:Array(String)} AND ${where} AND ${between('timestamp')}
       GROUP BY metric, container, bucket ORDER BY bucket`,
      { project, step, metrics, node: of.node ?? '', pod: of.pod ?? '', namespace: of.namespace ?? '', cluster: of.cluster ?? '', ...windowParams(w) },
    )
  }

  /** What a pod's apps sent: spans and logs counted, so the page can link to them. */
  podSignals(project: string, w: Window, pod: string) {
    const params = { project, pod, ...windowParams(w) }
    return Promise.all([
      this.rows<{ service: string; spans: number; errors: number }>(
        `SELECT service, count() AS spans, countIf(status_code = 2) AS errors FROM spans
         WHERE project_id = {project:String} AND resource['k8s.pod.name'] = {pod:String} AND ${between('timestamp')} GROUP BY service`,
        params,
      ),
      this.rows<{ level: string; n: number }>(
        `SELECT level, count() AS n FROM logs WHERE project_id = {project:String} AND resource['k8s.pod.name'] = {pod:String} AND ${between('timestamp')} GROUP BY level`,
        params,
      ),
    ])
  }

  // ---------- hosts: the collector's hostmetrics receiver, on any machine ----------

  /** Each host's latest gauges, per CPU, state, device and mount point. */
  hostLatest(project: string, w: Window) {
    return this.rows<{ host: string; metric: string; state: string; cpu: string; device: string; mountpoint: string; value: number; at: number; os: string; arch: string; node: string; cluster: string }>(
      `SELECT resource['host.name'] AS host, metric, attributes['state'] AS state, attributes['cpu'] AS cpu, attributes['device'] AS device, attributes['mountpoint'] AS mountpoint,
              argMax(value, timestamp) AS value, toUnixTimestamp(max(timestamp)) AS at,
              any(resource['os.type']) AS os, any(resource['host.arch']) AS arch, any(resource['k8s.node.name']) AS node, any(resource['k8s.cluster.name']) AS cluster
       FROM metric_points
       WHERE project_id = {project:String} AND resource['host.name'] != '' AND ${between('timestamp')}
         AND metric IN ('system.cpu.utilization', 'system.cpu.load_average.1m', 'system.cpu.load_average.5m', 'system.cpu.load_average.15m',
                        'system.memory.usage', 'system.memory.utilization', 'system.filesystem.usage', 'system.filesystem.utilization')
       GROUP BY host, metric, state, cpu, device, mountpoint
       LIMIT 100000`,
      { project, ...windowParams(w) },
    )
  }

  /** Bytes a second over the last five minutes of the window, from the cumulative network and disk counters. */
  hostRates(project: string, w: Window) {
    const recent = w.to / 1000 - 300
    return this.rows<{ host: string; metric: string; direction: string; rate: number }>(
      `SELECT host, metric, direction, sum(rate) AS rate FROM (
         SELECT host, metric, direction, series, ${PER_SECOND} AS rate
         FROM (SELECT resource['host.name'] AS host, metric, attributes['direction'] AS direction, series, timestamp, ${added()} AS added, ${SINCE} AS since
               FROM metric_points WHERE ${IO} AND resource['host.name'] != '')
         WHERE since < timestamp AND timestamp >= toDateTime64({recent:Float64}, 9, 'UTC')
         GROUP BY host, metric, direction, series)
       GROUP BY host, metric, direction`,
      { project, recent, from: recent - BEFORE_SECONDS, to: w.to / 1000 },
    )
  }

  /** CPU busy (1 - idle), memory used and load over time: all hosts, or one. */
  hostSeries(project: string, w: Window, step: number, host?: string) {
    return this.rows<{ host: string; bucket: number; cpu: number | null; memory: number | null; load1: number | null }>(
      `SELECT resource['host.name'] AS host, toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket,
              1 - avgIf(value, metric = 'system.cpu.utilization' AND attributes['state'] = 'idle') AS cpu,
              avgIf(value, metric = 'system.memory.utilization' AND attributes['state'] = 'used') AS memory,
              avgIf(value, metric = 'system.cpu.load_average.1m') AS load1
       FROM metric_points
       WHERE project_id = {project:String} AND resource['host.name'] != '' ${host ? "AND resource['host.name'] = {host:String}" : ''} AND ${between('timestamp')}
         AND metric IN ('system.cpu.utilization', 'system.memory.utilization', 'system.cpu.load_average.1m')
       GROUP BY host, bucket ORDER BY bucket`,
      { project, step, host: host ?? '', ...windowParams(w) },
    )
  }

  /** Network and disk bytes a second over time for one host, at each time its counters were read. */
  hostIo(project: string, w: Window, step: number, host: string) {
    return this.rows<{ metric: string; direction: string; bucket: number; rate: number }>(
      `SELECT metric, direction, bucket, sum(rate) AS rate FROM (
         SELECT metric, direction, series, toUnixTimestamp(toStartOfInterval(timestamp, toIntervalSecond({step:UInt32}))) AS bucket, ${PER_SECOND} AS rate
         FROM (SELECT metric, attributes['direction'] AS direction, series, timestamp, ${added()} AS added, ${SINCE} AS since
               FROM metric_points WHERE ${IO} AND resource['host.name'] = {host:String})
         WHERE since < timestamp AND bucket >= {cut:UInt64}
         GROUP BY metric, direction, series, bucket)
       GROUP BY metric, direction, bucket ORDER BY bucket`,
      { project, step, host, cut: Math.floor(w.from / 1000 / step) * step, from: w.from / 1000 - BEFORE_SECONDS, to: w.to / 1000 },
    )
  }

  // ---------- Kubernetes events: the k8s_events receiver sends each as a log record ----------
  // The object an event is about is in the record's resource (k8s.object.*), its namespace in the attributes;
  // either is read from the other place too, for collectors that put them there.

  events(project: string, w: Window, of: { kind?: string; name?: string; namespace?: string; warnings?: boolean } = {}) {
    const where = [`project_id = {project:String}`, `attributes['k8s.event.reason'] != ''`, between('timestamp')]
    if (of.kind) where.push(`${EVENT_KIND} = {kind:String}`)
    if (of.name) where.push(`${EVENT_OBJECT} = {name:String}`)
    if (of.namespace) where.push(`${EVENT_NAMESPACE} = {namespace:String}`)
    // The column by its table: beside `any(level) AS level` the bare name would mean the aggregate.
    if (of.warnings) where.push(`logs.level IN ('warn', 'error', 'fatal')`)
    const params = { project, kind: of.kind ?? '', name: of.name ?? '', namespace: of.namespace ?? '', ...windowParams(w) }
    return Promise.all([
      this.rows<{ time: string; level: string; reason: string; kind: string; object: string; namespace: string; node: string; message: string; count: number; cluster: string; uid: string }>(
        `SELECT formatDateTime(timestamp, '%FT%T.%fZ', 'UTC') AS time, level, attributes['k8s.event.reason'] AS reason, ${EVENT_KIND} AS kind,
                ${EVENT_OBJECT} AS object, ${EVENT_NAMESPACE} AS namespace, body AS message, resource['k8s.node.name'] AS node,
                toUInt32OrZero(attributes['k8s.event.count']) AS count, resource['k8s.cluster.name'] AS cluster, attributes['k8s.event.uid'] AS uid
         FROM logs WHERE ${where.join(' AND ')} ORDER BY timestamp DESC LIMIT 300`,
        params,
      ),
      this.rows<{ reason: string; level: string; n: number; objects: number }>(
        `SELECT attributes['k8s.event.reason'] AS reason, any(level) AS level, uniqExact(if(attributes['k8s.event.uid'] != '', attributes['k8s.event.uid'], toString(timestamp))) AS n, uniqExact(${EVENT_OBJECT}) AS objects
         FROM logs WHERE ${where.join(' AND ')} GROUP BY reason ORDER BY n DESC LIMIT 50`,
        params,
      ),
    ])
  }
}
