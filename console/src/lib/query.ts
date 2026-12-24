// What a panel, a rule or a page asks for: the address that answers it, its name in words, and how its values print.
import type { MetricPanelQuery, PanelQuery, Params } from './api.ts'
import { metricFormat } from './format.ts'

export type MetricQuery = { metric: string; agg?: string; group_by?: string[]; where?: string[]; service?: string[] }
/** A panel's query: a stored PanelQuery, or a metric query (without a source) as pages build them. */
export type AnyQuery = PanelQuery | MetricQuery

export const isMetric = (q: AnyQuery): q is MetricQuery | MetricPanelQuery => !('source' in q) || q.source === 'metrics'
/** Whether a query is a share of visits or people, and not a count of clicks. */
export const isShare = (q: { source?: string; measure?: string }) => q.source === 'replays' && !!q.measure?.startsWith('error_free')

/** The endpoint and parameters that answer a query; every source answers with the same series shape. */
export function requestOf(q: AnyQuery): { path: string; params: Params } {
  if (isMetric(q)) return { path: `/v1/metrics/${encodeURIComponent(q.metric)}/query`, params: { agg: q.agg, group_by: q.group_by, where: q.where, service: 'service' in q ? q.service : undefined } }
  if (q.source === 'traces') return { path: '/v1/traces/series', params: { measure: q.measure, service: q.service, operation: q.operation, group_by: q.group_by, kind: q.kind, where: q.where, step: q.step } }
  if (q.source === 'logs') return { path: '/v1/logs/series', params: { measure: q.measure, service: q.service, level: q.level, q: q.q, group_by: q.group_by, where: q.where } }
  if (q.source === 'profiles') return { path: '/v1/profiles/series', params: { service: q.service, type: q.type, function: q.function, measure: q.measure } }
  if (q.source === 'uptime') return { path: '/v1/uptime/series', params: { measure: q.measure, stat: q.stat, check: q.check, tag: q.tag, group_by: q.group_by } }
  if (q.source === 'replays') return { path: '/v1/replays/series', params: { measure: q.measure, kind: q.kind, page: q.page, element: q.element, service: q.service, release: q.release, min_visits: q.min_visits, group_by: q.group_by, step: q.step } }
  if (q.source === 'vitals') return { path: '/v1/web-vitals/series', params: { metric: q.metric, stat: q.stat, page: q.page, device: q.device, host: q.host, group_by: q.group_by } }
  return { path: '/v1/exceptions/series', params: { measure: q.measure, service: q.service, type: q.type, fingerprint: q.fingerprint, origin: q.origin, group_by: q.group_by } }
}

/** What an uptime query measures, in words. */
export const UPTIME_LABEL: Record<string, string> = { duration_ms: 'time taken', failed_share: 'failed checks', lcp_ms: 'LCP', ttfb_ms: 'TTFB', load_ms: 'load time', cls: 'CLS' }
const MEASURE_LABEL: Record<string, string> = { rate: 'requests', errors: 'failed requests', error_rate: 'error rate' }
const of = (...what: (string | string[] | undefined)[]) => {
  const names = what.flat().filter(Boolean)
  return names.length ? ` of ${names.join(', ')}` : ''
}
/** A name for what a query shows, for legends and empty states: "p95 latency of search". */
export function queryLabel(q: AnyQuery) {
  if (isMetric(q)) return q.metric
  if (q.source === 'traces') return `${MEASURE_LABEL[q.measure] ?? `${q.measure} latency`}${of(q.service, q.operation)}`
  if (q.source === 'profiles') return q.function ? `${q.measure === 'value' ? q.type ?? 'cpu' : `${q.measure === 'self_share' ? 'own ' : ''}share of ${q.type ?? 'cpu'}`} in ${q.function}` : `${q.type ?? 'cpu'} of ${q.service}`
  if (q.source === 'uptime') return `${UPTIME_LABEL[q.measure]}${q.measure === 'failed_share' ? '' : ` ${q.stat ?? 'avg'}`}${q.tag ? ` of ${q.tag}` : q.check?.length ? ` of ${q.check.length} ${q.check.length === 1 ? 'check' : 'checks'}` : ''}`
  if (q.source === 'replays') {
    if (isShare(q)) return `${q.measure === 'error_free' ? 'visits' : 'people'} free of errors${of(q.service, q.release)}`
    const clicks = q.kind ? `${q.kind} clicks` : 'rage and dead clicks'
    return `${q.measure === 'sessions' ? `sessions with ${clicks}` : clicks}${q.element ? ` on ${q.element}` : ''}${q.page ? ` at ${q.page}` : ''}`
  }
  if (q.source === 'vitals') return `${q.stat === 'poor_share' ? `poor ${q.metric} visits` : `${q.stat ?? 'p75'} ${q.metric}`}${of(q.page)}${q.device ? ` on ${q.device}` : ''}`
  if (q.source === 'exceptions') return `${q.type ?? 'exceptions'}${q.measure === 'rate' ? ' a second' : ''}${of(q.service)}${q.origin ? ' where they started' : ''}`
  return `${q.level?.length ? `${q.level.join(' and ')} ` : ''}logs${q.measure === 'rate' ? ' a second' : ''}${of(q.service)}${q.q ? ` with “${q.q}”` : ''}`
}

/** A rule's query for its chart. A share is judged over the whole window, so each point is one: finer ones may have too few visits for a figure. */
export const asJudged = (q: PanelQuery, c?: { window_minutes: number }): PanelQuery => (c && q.source === 'replays' && isShare(q) ? { ...q, step: c.window_minutes * 60 } : q)

/** Units of trace measures, as their series endpoint reports them. */
const TRACE_UNITS: Record<string, string> = { rate: '{request}/s', errors: '{error}/s', error_rate: '1' }
/** How a query's values print (thresholds, breaches), from the query and, for a metric, its unit. */
export function queryFormat(q: PanelQuery, metricUnit?: string) {
  if (q.source === 'metrics') return metricFormat(metricUnit ?? '', q.agg ?? '')
  if (q.source === 'traces') return metricFormat(TRACE_UNITS[q.measure] ?? 'ms', q.measure)
  if (q.source === 'exceptions') return metricFormat(q.measure === 'rate' ? '{exception}/s' : '{exception}', q.measure)
  if (q.source === 'vitals') return metricFormat(q.stat === 'poor_share' ? '1' : q.metric === 'CLS' ? '' : 'ms', q.stat ?? 'p75')
  if (q.source === 'uptime') return metricFormat(q.measure === 'failed_share' ? '1' : q.measure === 'cls' ? '' : 'ms', q.stat ?? 'avg')
  if (q.source === 'replays') return isShare(q) ? metricFormat('1', 'share') : metricFormat('', 'count')
  if (q.source === 'profiles') return metricFormat(q.function && q.measure !== 'value' ? '1' : /space|bytes/.test(q.type ?? '') ? 'By' : '', '')
  return metricFormat(q.measure === 'rate' ? '{log}/s' : '{log}', q.measure)
}
