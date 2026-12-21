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
  protocol: z.enum(['http', 'grpc', 'rpc', 'messaging', 'db']).optional(),
  min_ms: z.coerce.number().nonnegative().optional(),
  max_ms: z.coerce.number().positive().optional(),
  // "key:value" on span or resource attributes. Repeat to add conditions.
  where: repeated(keyValue).pipe(z.array(z.string()).max(10)).optional(),
  root: z.enum(['true', 'false']).default('true'),
  trace_id: z.string().regex(/^[0-9a-fA-F]{32}$/).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
})
export type SearchQuery = z.infer<typeof searchQuery>

/** Which requests to hold against the rest: the failed ones, or those slower than slow_ms. */
export const compareQuery = searchQuery
  .pick({ from: true, to: true, service: true, operation: true, where: true })
  .extend({ by: z.enum(['errors', 'slow']), slow_ms: z.coerce.number().positive().optional() })
  .refine((q) => q.by !== 'slow' || q.slow_ms !== undefined, { path: ['slow_ms'], message: 'needed to compare slow requests' })
export type CompareQuery = z.infer<typeof compareQuery>

/** What a trace panel shows over time. */
export const TRACE_MEASURES = ['rate', 'errors', 'error_rate', 'p50', 'p90', 'p95', 'p99'] as const
export const seriesQuery = z.object({
  measure: z.enum(TRACE_MEASURES).default('rate'),
  service: repeated(z.string().max(256)).optional(),
  operation: z.string().min(1).max(1024).optional(),
  group_by: z.enum(['service', 'operation']).optional(),
  // entry: the requests a service receives (server and consumer spans), as its callers see them.
  kind: z.enum(['entry', 'all']).default('entry'),
  // "key:value" on span or resource attributes. Reads raw spans, which are kept 15 days.
  where: repeated(keyValue).pipe(z.array(z.string()).max(10)).optional(),
  step: z.coerce.number().int().min(60).max(86_400).optional(),
})
export type SeriesQuery = z.infer<typeof seriesQuery>

/** A service's Apdex threshold and key operations. */
export const serviceSettingsSchema = z.strictObject({
  apdex_ms: z.number().int().min(1).max(60_000),
  key_operations: z.array(z.string().min(1).max(1024)).max(50).refine((a) => new Set(a).size === a.length, 'key operations must be unique'),
})
export type ServiceSettings = z.infer<typeof serviceSettingsSchema>
