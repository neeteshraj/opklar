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
export const panelQuerySchema = z.discriminatedUnion('source', [metricQuerySchema, traceQuerySchema, logQuerySchema, exceptionQuerySchema])
export const panelSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  title: z.string().max(200),
  view: z.enum(['line', 'stat', 'table']),
  // Of a 12-column grid.
  width: z.union([z.literal(3), z.literal(4), z.literal(6), z.literal(8), z.literal(12)]),
  // Each source has its own shape, answered in the same series form.
  query: panelQuerySchema,
})
export const dashboardSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(''),
  panels: z.array(panelSchema).max(60),
})
export type DashboardSpec = z.infer<typeof dashboardSchema>
export type Panel = z.infer<typeof panelSchema>
export type PanelQuery = z.infer<typeof panelQuerySchema>
