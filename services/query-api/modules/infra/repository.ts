// Kubernetes, from the metrics the OpenTelemetry Collector sends: kubeletstats (node, pod and container usage)
// and k8s_cluster (pod phases, restarts, deployments, node conditions and allocatable resources).
import { between, type Db, windowParams } from '../../lib/clickhouse.ts'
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

const RESOURCE = `resource['k8s.cluster.name'] AS cluster, resource['k8s.node.name'] AS node, resource['k8s.namespace.name'] AS namespace,
  resource['k8s.pod.name'] AS pod, resource['k8s.deployment.name'] AS deployment, resource['k8s.container.name'] AS container`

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
}
