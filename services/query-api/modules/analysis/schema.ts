import { z } from 'zod'
import { DAY, isoTime, repeated } from '../../lib/http.ts'

const name = z.string().min(1).max(128)
const DURATION = /^(\d+)(m|h|d)$/
const seconds = (d: string) => {
  const [, n, unit] = DURATION.exec(d)!
  return Number(n) * { m: 60, h: 3600, d: 86_400 }[unit as 'm' | 'h' | 'd']
}

export const funnelQuery = z
  .strictObject({
    steps: repeated(name).pipe(z.array(name).min(2).max(10)),
    window: z.string().regex(DURATION, 'must look like 30m, 1h or 7d').default('1d'),
    from: isoTime.optional(),
    to: isoTime.optional(),
  })
  .transform((q) => ({ ...q, to: q.to ?? Date.now(), from: q.from ?? (q.to ?? Date.now()) - 30 * DAY, window: seconds(q.window) }))
  .refine((q) => q.window > 0 && q.window <= 90 * 86_400, { path: ['window'], message: 'must be between 1 minute and 90 days' })
  .refine((q) => q.from < q.to, { path: ['from'], message: 'must be before to' })
export type FunnelQuery = z.infer<typeof funnelQuery>

/** A cohort period: how ClickHouse starts and counts it, and how to step a date by it. */
export const UNITS = {
  day: { start: 'toStartOfDay', diff: 'day', add: (t: Date, k: number) => t.setUTCDate(t.getUTCDate() + k) },
  week: { start: 'toMonday', diff: 'week', add: (t: Date, k: number) => t.setUTCDate(t.getUTCDate() + 7 * k) },
  month: { start: 'toStartOfMonth', diff: 'month', add: (t: Date, k: number) => t.setUTCMonth(t.getUTCMonth() + k) },
}
export const retentionQuery = z
  .strictObject({
    start_event: name,
    // Omitted: any event counts as coming back.
    return_event: name.optional(),
    unit: z.enum(['day', 'week', 'month']).default('week'),
    periods: z.coerce.number().int().min(1).max(30).default(8),
    from: isoTime.optional(),
    to: isoTime.optional(),
  })
  .transform((q) => {
    const to = q.to ?? Date.now()
    const span = { day: DAY, week: 7 * DAY, month: 31 * DAY }[q.unit] * (q.periods + 1)
    return { ...q, to, from: q.from ?? to - span }
  })
  .refine((q) => q.from < q.to, { path: ['from'], message: 'must be before to' })
export type RetentionQuery = z.infer<typeof retentionQuery>
