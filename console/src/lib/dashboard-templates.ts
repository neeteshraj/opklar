// Starting points for a new dashboard, built only on what any OpenTelemetry-instrumented app sends.
import type { DashboardPanel } from '@/lib/api'

type Template = { key: string; title: string; description: string; panels: Omit<DashboardPanel, 'id'>[] }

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
  },
]
