import { z } from 'zod'
import { HOUR, keyValue, repeated, windowSchema } from '../../lib/http.ts'

/** A window defaulting to the last hour, at most `maxHours` long. */
export const windowOf = (maxHours: number) => windowSchema(HOUR, maxHours * HOUR, `the window may be at most ${maxHours} hours`)

export const searchQuery = z.strictObject({
  from: z.string().optional(),
  to: z.string().optional(),
  service: repeated(z.string().max(256)).optional(),
  operation: z.string().min(1).max(1024).optional(),
  status: z.enum(['error', 'ok']).optional(),
  min_ms: z.coerce.number().nonnegative().optional(),
  max_ms: z.coerce.number().positive().optional(),
  // "key:value" on span or resource attributes. Repeat to add conditions.
  where: repeated(keyValue).pipe(z.array(z.string()).max(10)).optional(),
  root: z.enum(['true', 'false']).default('true'),
  trace_id: z.string().regex(/^[0-9a-fA-F]{32}$/).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
})
export type SearchQuery = z.infer<typeof searchQuery>
