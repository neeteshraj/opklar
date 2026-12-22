import { z } from 'zod'
import { keyValue } from '../../lib/http.ts'
import { TRACE_MEASURES } from '../traces/schema.ts'

const key = z.string().min(1).max(256)
const filters = z.array(keyValue).max(10).optional()
const services = z.array(z.string().max(256)).max(20).optional()
/** A metric query as panels and alert rules store it. */
export const metricQuerySchema = z.object({
  source: z.literal('metrics'),
  metric: key,
  agg: z.string().max(20).optional(),
  group_by: z.array(key).max(4).optional(),
  where: filters,
})
/** Requests, errors or latency from spans; the same fields /v1/traces/series takes. */
const traceQuerySchema = z.object({
  source: z.literal('traces'),
  measure: z.enum(TRACE_MEASURES),
  service: services,
  operation: z.string().min(1).max(1024).optional(),
  group_by: z.enum(['service', 'operation']).optional(),
  kind: z.enum(['entry', 'all']).optional(),
  where: filters,
})
/** How many logs match; the same fields /v1/logs/series takes. */
const logQuerySchema = z.object({
  source: z.literal('logs'),
  measure: z.enum(['count', 'rate']),
  service: services,
  level: z.array(z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'unknown'])).max(7).optional(),
  q: z.string().max(500).optional(),
  group_by: z.enum(['level', 'service']).optional(),
  where: filters,
})
/** How many exceptions happen; the same fields /v1/exceptions/series takes. */
const exceptionQuerySchema = z.object({
  source: z.literal('exceptions'),
  measure: z.enum(['count', 'rate']),
  service: services,
  type: z.string().min(1).max(256).optional(),
  fingerprint: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  origin: z.boolean().optional(),
  group_by: z.enum(['service', 'type', 'group']).optional(),
})
/** Core Web Vitals from real visits; the same fields /v1/web-vitals/series takes. */
export const vitalsQuerySchema = z.object({
  source: z.literal('vitals'),
  metric: z.enum(['LCP', 'INP', 'CLS', 'FCP', 'TTFB']),
  /** A percentile of visits, or the share of visits rated poor. */
  stat: z.enum(['p50', 'p75', 'p90', 'poor_share']).default('p75'),
  page: z.string().max(500).optional(),
  device: z.enum(['mobile', 'tablet', 'desktop']).optional(),
  host: z.string().max(253).optional(),
  group_by: z.enum(['page', 'device']).optional(),
})
/**
 * Uptime results: how long checks took (a heartbeat's run, a page's load), the share of probes that failed, or a
 * browser check's web vitals. Of chosen checks, or those with a tag, or every check.
 */
export const uptimeQuerySchema = z.object({
  source: z.literal('uptime'),
  measure: z.enum(['duration_ms', 'failed_share', 'lcp_ms', 'ttfb_ms', 'load_ms', 'cls']),
  /** Over the probes in each bucket; the failed share is a share whatever this says. */
  stat: z.enum(['avg', 'p50', 'p95', 'max']).default('avg'),
  check: z.array(z.string().max(64)).max(20).optional(),
  tag: z.string().max(40).optional(),
  group_by: z.enum(['check', 'location']).optional(),
})
export const replaysFields = z.object({
  source: z.literal('replays'),
  measure: z.enum(['clicks', 'sessions', 'error_free', 'error_free_people']).default('clicks'),
  /** Of these apps, and this release, as the page's script tag names them. */
  service: services,
  release: z.string().min(1).max(256).optional(),
  /** Clicks: both kinds when left out. */
  kind: z.enum(['rage', 'dead']).optional(),
  page: z.string().max(2048).optional(),
  /** The element's selector, as the Frustration view shows it. */
  element: z.string().max(300).optional(),
  /** Shares: with fewer visits (or people) than this there is no figure, as one bad visit would decide it. */
  min_visits: z.coerce.number().int().min(1).max(1_000_000).optional(),
  group_by: z.enum(['page', 'element', 'kind', 'service', 'release']).optional(),
})
type Replays = z.infer<typeof replaysFields>
/** Whether a query asks for a share of visits or people, not a count of clicks. */
export const isShare = (q: Pick<Replays, 'measure'>) => q.measure.startsWith('error_free')
/** A share is of whole visits: nothing about a click narrows or splits it. */
export const wholeVisits = (q: Omit<Replays, 'source'>) => !isShare(q) || !(q.kind || q.page || q.element || ['page', 'element', 'kind'].includes(q.group_by ?? ''))
export const WHOLE_VISITS = { path: ['measure'], message: 'a share of visits has no kind, page or element: narrow or group it by service or release' }
/**
 * From session replays. Rage clicks and dead clicks: how many, or how many sessions had one (each counted once, at
 * its first in the period). Or the share of visits, or of people, that met no error in the page.
 */
export const replaysQuerySchema = replaysFields.refine(wholeVisits, WHOLE_VISITS)
/**
 * Continuous profiles: one function's share of a service's profile (CPU, allocations...), with what it calls
 * (total_share) or on its own (self_share); or the amount itself (value), of the function or the whole service.
 */
export const profilesQuerySchema = z.object({
  source: z.literal('profiles'),
  service: z.string().min(1).max(256),
  type: z.string().min(1).max(64).default('cpu'),
  function: z.string().min(1).max(1024).optional(),
  measure: z.enum(['total_share', 'self_share', 'value']).default('total_share'),
})
export const panelQuerySchema = z.discriminatedUnion('source', [metricQuerySchema, traceQuerySchema, logQuerySchema, exceptionQuerySchema, vitalsQuerySchema, profilesQuerySchema, uptimeQuerySchema, replaysQuerySchema])
export const panelSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  title: z.string().max(200),
  // Over time: line, bar (stacked). One figure per group: stat, pie (each group's share), toplist (ranked), table.
  view: z.enum(['line', 'bar', 'stat', 'pie', 'toplist', 'table']),
  // Of a 12-column grid.
  width: z.union([z.literal(3), z.literal(4), z.literal(6), z.literal(8), z.literal(12)]),
  // Each source has its own shape, answered in the same series form.
  query: panelQuerySchema,
})
/**
 * A dropdown at the top of a dashboard that narrows every panel to one value of an attribute: the service,
 * the environment, a namespace, any key. "service" means the service itself; other keys match record or
 * resource attributes. The chosen values live in the link (?var.<name>=value), not in the dashboard.
 */
export const variableSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, 'lower-case letters, digits and _, starting with a letter'),
  label: z.string().trim().min(1).max(60),
  key: z.string().regex(/^[A-Za-z0-9_.\-/]{1,128}$/, 'an attribute key such as deployment.environment.name'),
})
export const dashboardSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(2000).default(''),
    panels: z.array(panelSchema).max(60),
    variables: z.array(variableSchema).max(8).default([]),
  })
  .refine((d) => new Set(d.variables.map((v) => v.name)).size === d.variables.length, { path: ['variables'], message: 'variable names must differ' })
export type Variable = z.infer<typeof variableSchema>
export type DashboardSpec = z.infer<typeof dashboardSchema>
export type Panel = z.infer<typeof panelSchema>
export type PanelQuery = z.infer<typeof panelQuerySchema>
export type VitalsQuery = z.infer<typeof vitalsQuerySchema>
export type UptimeQuery = z.infer<typeof uptimeQuerySchema>
export type ReplaysQuery = z.infer<typeof replaysQuerySchema>
export type ProfilesQuery = z.infer<typeof profilesQuerySchema>
