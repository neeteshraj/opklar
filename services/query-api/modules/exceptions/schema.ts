import { z } from 'zod'
import { DAY, repeated, windowSchema } from '../../lib/http.ts'

export const exceptionWindow = windowSchema(DAY, 15 * DAY, 'exceptions are kept for 15 days')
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
