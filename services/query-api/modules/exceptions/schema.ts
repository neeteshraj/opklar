import { z } from 'zod'
import { DAY, repeated } from '../../lib/http.ts'
import { retainedWindow } from '../../lib/retention.ts'

export const exceptionWindow = retainedWindow('exceptions', DAY)
export const fingerprint = z.string().regex(/^[0-9a-f]{16}$/)

export const listQuery = z.object({
  // open: unresolved, and resolved ones that came back. The default.
  status: z.enum(['open', 'resolved', 'ignored', 'all']).default('open'),
  service: repeated(z.string().max(256)).optional(),
  q: z.string().max(500).optional(),
  trace_id: z.string().regex(/^[0-9a-f]{32}$/).optional(),
  // Only groups that start most of their failures, leaving out the same failure passed up through callers.
  origin: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
})
export type ListQuery = z.infer<typeof listQuery>

export const statusBody = z.object({ status: z.enum(['unresolved', 'resolved', 'ignored']) })
export type Decision = z.infer<typeof statusBody>['status']
/** A group's status as shown: a decision, or "regressed" when a resolved group is seen again. */
export type Status = Decision | 'regressed'

/** Which exceptions a panel or alert counts. */
const exceptionFilters = {
  service: repeated(z.string().max(256)).optional(),
  // An exception type, e.g. CardDeclinedError.
  type: z.string().min(1).max(256).optional(),
  // One group.
  fingerprint: fingerprint.optional(),
  // Only exceptions thrown where the failure started, not the same one passed up through callers.
  origin: z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]).optional(),
}
export const seriesQuery = z.object({
  ...exceptionFilters,
  measure: z.enum(['count', 'rate']).default('count'),
  group_by: z.enum(['service', 'type', 'group']).optional(),
  step: z.coerce.number().int().min(10).max(86_400).optional(),
})
export type SeriesQuery = z.infer<typeof seriesQuery>
export type ExceptionFilters = Pick<SeriesQuery, 'service' | 'type' | 'fingerprint' | 'origin'>
