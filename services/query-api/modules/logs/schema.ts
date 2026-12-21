import { z } from 'zod'
import { HOUR, isoTime, keyValue, repeated } from '../../lib/http.ts'
import { retention } from '../../lib/retention.ts'

/** What this server keeps of logs, read at each request. */
const max = () => retention().logs * 24 * HOUR
const LEVEL = z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'unknown'])

export const filters = z
  .object({
    from: isoTime.optional(),
    to: isoTime.optional(),
    service: repeated(z.string().max(256)).optional(),
    level: repeated(LEVEL).optional(),
    // Words to find in the message, case-insensitive.
    q: z.string().max(500).optional(),
    // "key:value" on log or resource attributes. Repeat to add conditions.
    where: repeated(keyValue).pipe(z.array(z.string()).max(10)).optional(),
    trace_id: z.string().regex(/^[0-9a-fA-F]{32}$/).optional(),
    span_id: z.string().regex(/^[0-9a-fA-F]{16}$/).optional(),
  })
  .transform((f) => {
    const to = f.to ?? Date.now()
    // A trace id pins the search to one request: look across the whole retention window.
    const from = f.from ?? (f.trace_id ? to - max() : to - HOUR)
    return { ...f, from, to }
  })
  .refine((f) => f.from < f.to, { path: ['from'], message: 'must be before to' })
  .refine((f) => f.to - f.from <= max(), { path: ['from'], message: 'the window is longer than this server keeps logs' })
export type Filters = z.infer<typeof filters>

export const listQuery = filters.and(
  z.object({
    limit: z.coerce.number().int().min(1).max(1000).default(200),
    // Paging: "before" for older pages, "after" for live tail. Nanoseconds since the epoch.
    before: z.string().regex(/^\d{1,20}$/).optional(),
    after: z.string().regex(/^\d{1,20}$/).optional(),
    // asc: oldest first, for the lines just after one (its context); desc, the default, newest first.
    order: z.enum(['asc', 'desc']).default('desc'),
  }),
)
export type ListQuery = z.infer<typeof listQuery>

/** What a log panel shows over time: how many logs match, per level or service. */
export const seriesQuery = filters.and(
  z.object({
    measure: z.enum(['count', 'rate']).default('count'),
    group_by: z.enum(['level', 'service']).optional(),
    step: z.coerce.number().int().min(10).max(86_400).optional(),
  }),
)
export type SeriesQuery = z.infer<typeof seriesQuery>
