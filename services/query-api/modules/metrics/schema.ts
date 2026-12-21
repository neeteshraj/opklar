import { z } from 'zod'
import { HOUR, keyValue, repeated } from '../../lib/http.ts'
import { retainedWindow } from '../../lib/retention.ts'

export const metricWindow = retainedWindow('metrics', HOUR)

/** The aggregations each kind of metric supports; the first is the default. */
export const AGGS = {
  gauge: ['avg', 'sum', 'min', 'max'],
  updown: ['sum', 'avg', 'min', 'max'],
  counter: ['rate', 'increase'],
  histogram: ['p50', 'p90', 'p95', 'p99', 'avg', 'rate'],
  summary: ['p50', 'p90', 'p95', 'p99'],
} as const
export type Kind = keyof typeof AGGS

export type Meta = { metric: string; type: string; temporality: string; is_monotonic: boolean; unit: string; description: string }
export const kindOf = (m: Meta): Kind =>
  m.type === 'histogram' ? 'histogram' : m.type === 'summary' ? 'summary' : m.type === 'sum' ? (m.is_monotonic ? 'counter' : 'updown') : 'gauge'

const key = z.string().min(1).max(256)
export const metricQuery = z.object({
  agg: z.string().optional(),
  // Attribute keys (span or resource) to split by; "service" splits by service.
  group_by: repeated(key).pipe(z.array(key).max(4)).optional(),
  where: repeated(keyValue).pipe(z.array(z.string()).max(10)).optional(),
  service: repeated(key).optional(),
  step: z.coerce.number().int().min(10).max(86_400).optional(),
})
export type MetricQuery = z.infer<typeof metricQuery>
