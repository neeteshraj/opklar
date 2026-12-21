// Starting points for a new dashboard, built only on what any OpenTelemetry-instrumented app sends.
import type { DashboardPanel, DashboardVariable } from './api'

export type Template = { key: string; title: string; description: string; variables?: DashboardVariable[]; panels: Omit<DashboardPanel, 'id'>[] }

const ENV: DashboardVariable = { name: 'environment', label: 'Environment', key: 'deployment.environment.name' }
const NAMESPACE: DashboardVariable = { name: 'namespace', label: 'Namespace', key: 'k8s.namespace.name' }
const CLUSTER: DashboardVariable = { name: 'cluster', label: 'Cluster', key: 'k8s.cluster.name' }
const ERRORS = ['error', 'fatal']

export const TEMPLATES: Template[] = [
  {
    key: 'health',
    title: 'Service health',
    description: 'Requests, errors and latency for every service: the first place to look.',
    panels: [
      { title: 'Requests', view: 'stat', width: 4, query: { source: 'traces', measure: 'rate' } },
      { title: 'Error rate', view: 'stat', width: 4, query: { source: 'traces', measure: 'error_rate' } },
      { title: 'p95 latency', view: 'stat', width: 4, query: { source: 'traces', measure: 'p95' } },
      { title: 'Requests by service', view: 'line', width: 6, query: { source: 'traces', measure: 'rate', group_by: 'service' } },
      { title: 'Error rate by service', view: 'line', width: 6, query: { source: 'traces', measure: 'error_rate', group_by: 'service' } },
      { title: 'p95 latency by service', view: 'line', width: 6, query: { source: 'traces', measure: 'p95', group_by: 'service' } },
      { title: 'p99 latency by operation', view: 'table', width: 6, query: { source: 'traces', measure: 'p99', group_by: 'operation' } },
    ],
  },
  {
    key: 'errors',
    title: 'Logs and exceptions',
    description: 'What is going wrong: error logs and exceptions by service and kind.',
    panels: [
      { title: 'Logs by level', view: 'line', width: 6, query: { source: 'logs', measure: 'count', group_by: 'level' } },
      { title: 'Error logs by service', view: 'line', width: 6, query: { source: 'logs', measure: 'count', level: ['error', 'fatal'], group_by: 'service' } },
      { title: 'Exceptions by kind', view: 'line', width: 6, query: { source: 'exceptions', measure: 'count', group_by: 'type' } },
      { title: 'Exceptions by service', view: 'table', width: 6, query: { source: 'exceptions', measure: 'count', group_by: 'service' } },
    ],
  },
  {
    key: 'runtime',
    title: 'Runtime',
    description: 'Memory, CPU and database connection pools, from the OpenTelemetry runtime and client metrics.',
    panels: [
      { title: 'Memory', view: 'line', width: 6, query: { source: 'metrics', metric: 'process.memory.usage', agg: 'max', group_by: ['service'] } },
      { title: 'CPU', view: 'line', width: 6, query: { source: 'metrics', metric: 'process.cpu.utilization', agg: 'avg', group_by: ['service'] } },
      { title: 'Request duration p95, by route', view: 'line', width: 6, query: { source: 'metrics', metric: 'http.server.request.duration', agg: 'p95', group_by: ['http.route'] } },
      { title: 'Database pool connections', view: 'line', width: 6, query: { source: 'metrics', metric: 'db.client.connection.count', agg: 'max', group_by: ['service', 'db.client.connection.state'] } },
    ],
  },  {
    key: 'golden',
    title: 'Golden signals',
    description: 'Traffic, errors, latency and what is failing, for the whole system on one screen.',
    variables: [ENV, NAMESPACE],
    panels: [
      { title: 'Requests', view: 'stat', width: 3, query: { source: 'traces', measure: 'rate' } },
      { title: 'Error rate', view: 'stat', width: 3, query: { source: 'traces', measure: 'error_rate' } },
      { title: 'p95 latency', view: 'stat', width: 3, query: { source: 'traces', measure: 'p95' } },
      { title: 'Error logs', view: 'stat', width: 3, query: { source: 'logs', measure: 'count', level: ERRORS } },
      { title: 'Requests by service', view: 'bar', width: 8, query: { source: 'traces', measure: 'rate', group_by: 'service' } },
      { title: 'Share of traffic', view: 'pie', width: 4, query: { source: 'traces', measure: 'rate', group_by: 'service' } },
      { title: 'Slowest services, p95', view: 'toplist', width: 4, query: { source: 'traces', measure: 'p95', group_by: 'service' } },
      { title: 'Error rate by service', view: 'line', width: 4, query: { source: 'traces', measure: 'error_rate', group_by: 'service' } },
      { title: 'Exceptions by kind', view: 'pie', width: 4, query: { source: 'exceptions', measure: 'count', group_by: 'type' } },
      { title: 'Operations by p99', view: 'table', width: 12, query: { source: 'traces', measure: 'p99', group_by: 'operation' } },
    ],
  },
  {
    key: 'kubernetes',
    title: 'Kubernetes cluster',
    description: 'Nodes, namespaces and pods: where CPU and memory go, what restarts, and what is short of replicas.',
    variables: [CLUSTER, NAMESPACE],
    panels: [
      { title: 'Node CPU', view: 'stat', width: 3, query: { source: 'metrics', metric: 'k8s.node.cpu.usage', agg: 'sum' } },
      { title: 'Node memory in use', view: 'stat', width: 3, query: { source: 'metrics', metric: 'k8s.node.memory.working_set', agg: 'sum' } },
      { title: 'Pod CPU', view: 'stat', width: 3, query: { source: 'metrics', metric: 'k8s.pod.cpu.usage', agg: 'sum' } },
      { title: 'Container restarts', view: 'stat', width: 3, query: { source: 'metrics', metric: 'k8s.container.restarts', agg: 'sum' } },
      { title: 'CPU by namespace', view: 'bar', width: 8, query: { source: 'metrics', metric: 'k8s.pod.cpu.usage', agg: 'sum', group_by: ['k8s.namespace.name'] } },
      { title: 'Memory by namespace', view: 'pie', width: 4, query: { source: 'metrics', metric: 'k8s.pod.memory.working_set', agg: 'sum', group_by: ['k8s.namespace.name'] } },
      { title: 'Heaviest pods, memory', view: 'toplist', width: 4, query: { source: 'metrics', metric: 'k8s.pod.memory.working_set', agg: 'max', group_by: ['k8s.pod.name'] } },
      { title: 'Most restarted pods', view: 'toplist', width: 4, query: { source: 'metrics', metric: 'k8s.container.restarts', agg: 'max', group_by: ['k8s.pod.name'] } },
      { title: 'CPU by node', view: 'line', width: 4, query: { source: 'metrics', metric: 'k8s.node.cpu.usage', agg: 'avg', group_by: ['k8s.node.name'] } },
      { title: 'Deployments: available replicas', view: 'table', width: 12, query: { source: 'metrics', metric: 'k8s.deployment.available', agg: 'min', group_by: ['k8s.deployment.name'] } },
    ],
  },
  {
    key: 'data',
    title: 'Databases and caches',
    description: 'Every call to SQL, Redis and MongoDB: how often, how slow, which statements, and the connection pools behind them.',
    variables: [ENV],
    panels: [
      { title: 'Database calls', view: 'stat', width: 4, query: { source: 'metrics', metric: 'db.client.operation.duration', agg: 'rate' } },
      { title: 'Database p95', view: 'stat', width: 4, query: { source: 'metrics', metric: 'db.client.operation.duration', agg: 'p95' } },
      { title: 'Pool connections', view: 'stat', width: 4, query: { source: 'metrics', metric: 'db.client.connection.count', agg: 'sum' } },
      { title: 'Database calls by service', view: 'bar', width: 8, query: { source: 'metrics', metric: 'db.client.operation.duration', agg: 'rate', group_by: ['service'] } },
      { title: 'Redis calls by service', view: 'pie', width: 4, query: { source: 'traces', measure: 'rate', kind: 'all', where: ['db.system:redis'], group_by: 'service' } },
      { title: 'Slowest PostgreSQL statements, p95', view: 'toplist', width: 6, query: { source: 'traces', measure: 'p95', kind: 'all', where: ['db.system:postgresql'], group_by: 'operation' } },
      { title: 'Slowest Redis commands, p95', view: 'toplist', width: 6, query: { source: 'traces', measure: 'p95', kind: 'all', where: ['db.system:redis'], group_by: 'operation' } },
      { title: 'Pool connections by state', view: 'line', width: 6, query: { source: 'metrics', metric: 'db.client.connection.count', agg: 'max', group_by: ['service', 'db.client.connection.state'] } },
      { title: 'MongoDB p95 by service', view: 'line', width: 6, query: { source: 'traces', measure: 'p95', kind: 'all', where: ['db.system:mongodb'], group_by: 'service' } },
    ],
  },
  {
    key: 'logs',
    title: 'Logs and errors',
    description: 'How much is logged and by whom, where errors come from, and the exceptions behind them.',
    variables: [ENV],
    panels: [
      { title: 'Log lines', view: 'stat', width: 3, query: { source: 'logs', measure: 'count' } },
      { title: 'Errors', view: 'stat', width: 3, query: { source: 'logs', measure: 'count', level: ERRORS } },
      { title: 'Warnings', view: 'stat', width: 3, query: { source: 'logs', measure: 'count', level: ['warn'] } },
      { title: 'Exceptions', view: 'stat', width: 3, query: { source: 'exceptions', measure: 'count' } },
      { title: 'Logs by level', view: 'bar', width: 8, query: { source: 'logs', measure: 'count', group_by: 'level' } },
      { title: 'Who logs most', view: 'pie', width: 4, query: { source: 'logs', measure: 'count', group_by: 'service' } },
      { title: 'Where errors come from', view: 'toplist', width: 6, query: { source: 'logs', measure: 'count', level: ERRORS, group_by: 'service' } },
      { title: 'Exceptions by kind', view: 'line', width: 6, query: { source: 'exceptions', measure: 'count', group_by: 'type' } },
      { title: 'Exception groups', view: 'table', width: 12, query: { source: 'exceptions', measure: 'count', group_by: 'group' } },
    ],
  },
  {
    key: 'http',
    title: 'HTTP endpoints',
    description: 'Routes your services serve and the APIs they call: volume, status codes and the slowest of each.',
    variables: [ENV],
    panels: [
      { title: 'Requests served', view: 'stat', width: 4, query: { source: 'metrics', metric: 'http.server.request.duration', agg: 'rate' } },
      { title: 'Served p95', view: 'stat', width: 4, query: { source: 'metrics', metric: 'http.server.request.duration', agg: 'p95' } },
      { title: 'Outgoing calls p95', view: 'stat', width: 4, query: { source: 'metrics', metric: 'http.client.request.duration', agg: 'p95' } },
      { title: 'Requests by route', view: 'bar', width: 8, query: { source: 'metrics', metric: 'http.server.request.duration', agg: 'rate', group_by: ['http.route'] } },
      { title: 'Responses by status', view: 'pie', width: 4, query: { source: 'metrics', metric: 'http.server.request.duration', agg: 'rate', group_by: ['http.response.status_code'] } },
      { title: 'Slowest routes, p95', view: 'toplist', width: 6, query: { source: 'metrics', metric: 'http.server.request.duration', agg: 'p95', group_by: ['http.route'] } },
      { title: 'Slowest APIs called, p95', view: 'toplist', width: 6, query: { source: 'metrics', metric: 'http.client.request.duration', agg: 'p95', group_by: ['server.address'] } },
      { title: 'Operations by error rate', view: 'table', width: 12, query: { source: 'traces', measure: 'error_rate', group_by: 'operation' } },
    ],
  },
]
