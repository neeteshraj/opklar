import { z } from 'zod'

/** Latency thresholds a latency SLO can use, in milliseconds: the same list as span_sli_1m in schema.sql. */
export const LATENCY_THRESHOLDS_MS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] as const

export const sloSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000).default(''),
    // The service whose requests are measured; for an uptime SLO, empty.
    service: z.string().max(256).default(''),
    // availability: requests that did not fail. latency: requests that finished within threshold_ms.
    // uptime: probes of the uptime check check_id that passed, outside planned maintenance.
    kind: z.enum(['availability', 'latency', 'uptime']),
    check_id: z.string().max(64).optional(),
    threshold_ms: z
      .number()
      .refine((n) => (LATENCY_THRESHOLDS_MS as readonly number[]).includes(n), { message: `one of ${LATENCY_THRESHOLDS_MS.join(', ')}` })
      .optional(),
    // The share of good requests promised, e.g. 0.999.
    objective: z.number().min(0.5).max(0.99999),
    window_days: z.number().int().min(1).max(30),
  })
  .refine((s) => s.kind !== 'latency' || s.threshold_ms !== undefined, { path: ['threshold_ms'], message: 'a latency SLO needs threshold_ms' })
  .refine((s) => s.kind !== 'uptime' || !!s.check_id, { path: ['check_id'], message: 'an uptime SLO needs check_id' })
  .refine((s) => s.kind === 'uptime' || !!s.service, { path: ['service'], message: 'choose a service' })

export type SloSpec = z.infer<typeof sloSchema>
export type Slo = SloSpec & { id: string }
/** Requests (or an uptime check's probes) in one time bucket: all of them, and the good ones. */
export type Bucket = { t: number; total: number; good: number }
