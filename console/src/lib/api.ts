import type { SpanProtocol } from './protocol'
import { keepPreviousData, useQuery, type UseQueryOptions } from '@tanstack/react-query'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export type Params = Record<string, string | number | boolean | undefined | null | (string | number)[]>

export function apiUrl(path: string, params: Params = {}) {
  const u = new URL(path, location.origin)
  for (const [k, v] of Object.entries(params)) {
    for (const item of [v].flat()) if (item !== undefined && item !== null && item !== '') u.searchParams.append(k, String(item))
  }
  return u.pathname + u.search
}

/** Called when a request finds the session gone: the shell goes back to sign-in. */
let onSignedOut = () => {}
export const whenSignedOut = (f: () => void) => {
  onSignedOut = f
}
const PROJECT = 'opklar.project'
/** Which project a request is about. By the former name too: a server from when Opklar was called Oriel, before an upgrade is through or after going back, would answer for another. */
export const projectHeaders = (project: string | null): Record<string, string> => (project ? { 'x-opklar-project': project, 'x-oriel-project': project } : {})

/** A request to the query API, as the signed-in user, for the project in use. Pass init to send a JSON body. */
export async function api<T>(path: string, params: Params = {}, init?: { method: 'POST' | 'PUT' | 'DELETE'; body?: unknown }): Promise<T> {
  const res = await fetch(apiUrl(path, params), {
    method: init?.method,
    credentials: 'same-origin',
    headers: {
      ...projectHeaders(localStorage.getItem(PROJECT)),
      ...(init?.body !== undefined && { 'content-type': 'application/json' }),
    },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}))
  if (res.status === 401 && !path.startsWith('/v1/auth/')) onSignedOut()
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`)
  return body as T
}

/** The cache key of a GET. The project is part of it: switching projects never shows another project's data. */
export const queryKeyOf = (path: string, params: Params = {}) => [path, params, localStorage.getItem(PROJECT)]

/** A GET, cached by path and params. Pass null as the path to skip it. */
export function useApi<T>(path: string | null, params: Params = {}, options: Partial<UseQueryOptions<T>> = {}) {
  return useQuery<T>({
    queryKey: queryKeyOf(path ?? '', params),
    queryFn: () => api<T>(path!, params),
    enabled: path !== null,
    placeholderData: keepPreviousData,
    retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
    ...options,
  })
}

// ---------- response types ----------

export type ServiceSummary = {
  service: string
  calls: number
  errors: number
  error_rate: number
  rate_per_second: number
  p50_ms: number
  p90_ms: number
  p95_ms: number
  p99_ms: number
  measured_on: string
  apdex: number | null
  apdex_threshold_ms: number
}
export type ServiceDetail = {
  service: string
  interval_seconds: number
  apdex: number | null
  apdex_threshold_ms: number
  p50_ms: number
  p95_ms: number
  p99_ms: number
  key_operations: string[]
  series: { time: string; apdex: number | null; rate_per_second: number; error_rate: number; p50_ms: number | null; p95_ms: number | null; p99_ms: number | null }[]
  operations: { name: string; kind: string; key: boolean; apdex: number | null; calls: number; errors: number; error_rate: number; p50_ms: number; p95_ms: number; p99_ms: number; protocol?: SpanProtocol; protocol_label?: string }[]
}
export type SpanListItem = {
  trace_id: string
  span_id: string
  service: string
  name: string
  kind: string
  timestamp: string
  duration_ms: number
  status_code: number
  status_message: string
  http_method: string
  http_route: string
  http_status_code: number
  /** What it spoke (http, grpc, rpc, messaging, db) and which broker, RPC system or database. */
  protocol: string
  system: string
  /** The whole request's size, for listed traces: spans, services, failed spans. */
  trace_spans: number | null
  trace_services: number | null
  trace_errors: number | null
}
export type LatencyBucket = { from_ms: number; to_ms: number; count: number; errors: number }
export type SpanSearch = { total: number; errors: number; p50_ms: number; p95_ms: number; p99_ms: number; max_ms: number; spans: SpanListItem[]; histogram: LatencyBucket[] }
export type TraceSpan = {
  span_id: string
  parent_span_id: string
  service: string
  name: string
  kind: string
  timestamp: string
  offset_ms: number
  duration_ms: number
  status_code: number
  status_message: string
  attributes: Record<string, string>
  resource: Record<string, string>
  events: { timestamp: string; name: string; attributes: Record<string, string> }[]
  links: { trace_id: string; span_id: string }[]
}
export type Trace = { trace_id: string; start: string; duration_ms: number; services: string[]; spans: TraceSpan[] }
export type Protocol = 'http' | 'grpc' | 'rpc' | 'messaging' | 'db' | 'other'
export type NodeKind = 'service' | 'gateway' | 'frontend' | 'database' | 'cache' | 'queue' | 'external'
/** A node on the service map: what it is, its technology, and where it runs in Kubernetes when known. */
export type MapNode = {
  id: string
  kind: NodeKind
  tech?: string
  language?: string
  instances?: number
  k8s?: { cluster?: string; namespaces: string[]; nodes: string[]; pods: number; deployment?: string }
}
export type ServiceMap = {
  nodes: MapNode[]
  /** protocol: http, grpc, rpc (other RPC systems), messaging (event-driven, through a broker), db, other. */
  edges: { source: string; target: string; protocol: Protocol; label?: string; detail?: string; calls: number; errors: number; error_rate: number; p95_ms: number }[]
}
export type Dependencies = {
  external: { target: string; calls: number; errors: number; error_rate: number; p50_ms: number; p95_ms: number; p99_ms: number }[]
  databases: { system: string; operation: string; collection: string; calls: number; errors: number; error_rate: number; p50_ms: number; p95_ms: number; p99_ms: number }[]
}
export type StatsRow = { value: number | null; time?: string; group?: string | null }
export type Stats = { event_name: string | null; measure: string; from: string; to: string; rows: StatsRow[] }
export type EventName = { event_name: string; events: string; last_seen: string }
export type Property = { key: string; seen: number; type: string }
export type RecentEvent = {
  event_id: string
  event_name: string
  timestamp: string
  ingested_at: string
  user_id: string
  anonymous_id: string
  properties: string
}
export type Funnel = { window_seconds: number; steps: { event_name: string; people: number; conversion_from_previous: number; conversion_from_start: number }[] }
export type Retention = { unit: 'day' | 'week' | 'month'; periods: number; cohorts: { cohort: string; people: number; returned: (number | null)[] }[] }
export type DeadLetter = { failed_at: string; error_type: string; error_message: string; stack_hash: string; source: string; payload: string }

export const RESERVED = new Set(['$identify', '$web_vital'])

export type LogLine = {
  id: string
  ns: string
  timestamp: string
  level: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal' | 'unknown'
  severity_text: string
  service: string
  body: string
  trace_id: string
  span_id: string
  event_name: string
  scope: string
  attributes: Record<string, string>
  resource: Record<string, string>
}
export type LogPage = { logs: LogLine[]; next_before: string | null }
export type LogHistogram = { interval_seconds: number; buckets: { time: string; level: string; count: number }[] }
export type LogFacets = { services: { value: string; count: number }[]; levels: { value: string; count: number }[] }

export type MetricKind = 'gauge' | 'updown' | 'counter' | 'histogram' | 'summary'
export type MetricInfo = {
  metric: string
  type: string
  temporality: string
  is_monotonic: boolean
  unit: string
  description: string
  last_seen: string
  kind: MetricKind
  aggregations: string[]
}
export type MetricKeys = { keys: { key: string; values: string[]; source: 'service' | 'attribute' | 'resource' }[] }
export type MetricResult = {
  metric: string
  unit: string
  kind: MetricKind
  agg: string
  aggregations: string[]
  interval_seconds: number
  truncated: boolean
  series: { labels: Record<string, string>; points: [number, number | null][] }[]
}

export type MetricPanelQuery = { source: 'metrics'; metric: string; agg?: string; group_by?: string[]; where?: string[] }
export type TraceMeasure = 'rate' | 'errors' | 'error_rate' | 'p50' | 'p90' | 'p95' | 'p99'
export type TracePanelQuery = {
  source: 'traces'
  measure: TraceMeasure
  service?: string[]
  operation?: string
  group_by?: 'service' | 'operation'
  kind?: 'entry' | 'all'
  where?: string[]
  /** Bucket size in seconds; `whole` gives one figure for the whole range. */
  step?: number | 'whole'
}
export type LogPanelQuery = {
  source: 'logs'
  measure: 'count' | 'rate'
  service?: string[]
  level?: string[]
  q?: string
  group_by?: 'level' | 'service'
  where?: string[]
}
export type ExceptionPanelQuery = {
  source: 'exceptions'
  measure: 'count' | 'rate'
  service?: string[]
  type?: string
  fingerprint?: string
  origin?: boolean
  group_by?: 'service' | 'type' | 'group'
}
export type VitalsMetric = 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB'
export type VitalsPanelQuery = {
  source: 'vitals'
  metric: VitalsMetric
  stat?: 'p50' | 'p75' | 'p90' | 'poor_share'
  page?: string
  device?: 'mobile' | 'tablet' | 'desktop'
  host?: string
  group_by?: 'page' | 'device'
}
/** A function's share of a service's profile over time (with its callees, or on its own), or the amount itself. */
export type ProfilesPanelQuery = {
  source: 'profiles'
  service: string
  type?: string
  function?: string
  measure?: 'total_share' | 'self_share' | 'value'
  /** One series only. */
  group_by?: undefined
}
/** Uptime results: time taken, share failed, or a browser check's vitals; of chosen checks, a tag's, or all. */
export type UptimePanelQuery = {
  source: 'uptime'
  measure: 'duration_ms' | 'failed_share' | 'lcp_ms' | 'ttfb_ms' | 'load_ms' | 'cls'
  stat?: 'avg' | 'p50' | 'p95' | 'max'
  check?: string[]
  tag?: string
  group_by?: 'check' | 'location'
}
/**
 * Rage and dead clicks from session replays, or the sessions that had one; of a page or an element, or all. Or the
 * share of visits, or of people, that met no error in the page; of an app or a release, or all.
 */
export type ReplaysPanelQuery = {
  source: 'replays'
  measure?: 'clicks' | 'sessions' | 'error_free' | 'error_free_people'
  kind?: 'rage' | 'dead'
  page?: string
  element?: string
  service?: string[]
  release?: string
  min_visits?: number
  group_by?: 'page' | 'element' | 'kind' | 'service' | 'release'
  step?: number
}
export type PanelQuery = MetricPanelQuery | TracePanelQuery | LogPanelQuery | ExceptionPanelQuery | VitalsPanelQuery | ProfilesPanelQuery | UptimePanelQuery | ReplaysPanelQuery
export type PanelView = 'line' | 'bar' | 'stat' | 'pie' | 'toplist' | 'table'
export type PanelWidth = 3 | 4 | 6 | 8 | 12
export type DashboardPanel = { id: string; title: string; view: PanelView; width: PanelWidth; query: PanelQuery }
export type DashboardVariable = { name: string; label: string; key: string }
export type Dashboard = { id: string; title: string; description: string; panels: DashboardPanel[]; variables?: DashboardVariable[]; updated_at: string }
export type DashboardSummary = Omit<Dashboard, 'panels'> & { panels: number }

type Reduce = 'avg' | 'max' | 'min' | 'last' | 'sum'
export type AlertCondition =
  | { type: 'threshold'; reduce: Reduce; window_minutes: number; op: 'above' | 'below'; threshold: number }
  | { type: 'anomaly'; reduce: Reduce; window_minutes: number; direction: 'above' | 'below' | 'both'; sensitivity: number; baseline_hours: number }
  // Exceptions only: a group never seen before, or a resolved group happening again.
  | { type: 'new'; window_minutes: number }
  | { type: 'regression'; window_minutes: number }
  // Traces only: a deploy of the watched services made errors or p95 worse.
  | { type: 'deploy'; window_minutes: number }
export type AlertChannel =
  | { type: 'webhook' | 'slack' | 'teams' | 'discord'; url: string }
  | { type: 'email'; to: string[] }
  | { type: 'pagerduty'; routing_key: string; region: 'us' | 'eu' }
  | { type: 'opsgenie'; api_key: string; region: 'us' | 'eu' }
  | { type: 'telegram'; bot_token: string; chat_id: string }
export type Severity = 'critical' | 'warning' | 'info'
export type AlertSpec = { name: string; description: string; enabled: boolean; severity?: Severity; query: PanelQuery; condition: AlertCondition; channels: AlertChannel[] }
export type AlertResult = { state: 'firing' | 'ok' | 'nodata'; value: number | null; breaches: { labels: Record<string, string>; value: number; expected?: number; replay?: { session_id: string; at: string } }[]; message: string }
export type AlertState = AlertResult & { since: string; evaluated_at: string; acked_at?: string; acked_by?: string; escalated?: boolean }
/** window: a planned silence covering the rule now, apart from a silence set by hand. */
export type AlertRule = AlertSpec & { id: string; state: AlertState | null; silenced_until: string | null; window?: { reason: string; ends_at: string } | null }
export type AlertEvent = { rule_id?: string; at: string; state: AlertResult['state']; value: number | null; message: string }

export type ExceptionStatus = 'unresolved' | 'regressed' | 'resolved' | 'ignored'
export type ExceptionGroup = {
  fingerprint: string
  type: string
  message: string
  culprit: string
  services: string[]
  events: number
  users: number
  first_seen: string
  last_seen: string
  status: ExceptionStatus
  origin_share: number | null
  trend: number[]
}
export type ExceptionDetail = {
  fingerprint: string
  type: string
  message: string
  stacktrace: string
  culprit: string
  service: string
  operation: string
  trace_id: string
  span_id: string
  source: 'span' | 'log' | 'page'
  resource: Record<string, string>
  at: string
  first_seen: string
  events: number
  users: number
  services: string[]
  last_seen: string
  escaped: number
  status: ExceptionStatus
  status_changed_at: string | null
  interval_seconds: number
  series: [number, number][]
  dimensions: Record<string, { value: string; n: number }[]>
  messages: { message: string; n: number }[]
  recent: { at: string; service: string; operation: string; message: string; trace_id: string; span_id: string; source: string; session_id: string; user: string }[]
  related: { fingerprint: string; type: string; service: string; culprit: string; traces: number; first: number }[]
}
