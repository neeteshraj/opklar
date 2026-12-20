import { z } from 'zod'
import { keyValue } from '../../lib/http.ts'

const key = z.string().min(1).max(256)
/** A metric query as panels and alert rules store it. */
export const panelQuerySchema = z.object({
  source: z.literal('metrics'),
  metric: key,
  agg: z.string().max(20).optional(),
  group_by: z.array(key).max(4).optional(),
  where: z.array(keyValue).max(10).optional(),
})
export const panelSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  title: z.string().max(200),
  view: z.enum(['line', 'stat', 'table']),
  // Of a 12-column grid.
  width: z.union([z.literal(3), z.literal(4), z.literal(6), z.literal(8), z.literal(12)]),
  // Room for traces and logs queries later: each source has its own shape.
  query: panelQuerySchema,
})
export const dashboardSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(''),
  panels: z.array(panelSchema).max(60),
})
export type DashboardSpec = z.infer<typeof dashboardSchema>
export type Panel = z.infer<typeof panelSchema>
