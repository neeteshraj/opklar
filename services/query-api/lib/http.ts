// Request parsing and errors, shared by every module's routes.
import { z } from 'zod'

export { fail, parse, problems } from '../../shared/validation.ts'

export const HOUR = 3_600_000
export const DAY = 24 * HOUR
/** An ISO 8601 time with an offset, as milliseconds since the epoch. */
export const isoTime = z.iso.datetime({ offset: true }).transform((t) => Date.parse(t))
/** A query parameter that may be given once or repeated: always an array. */
export const repeated = <T extends z.ZodType>(item: T) => z.union([item.transform((v) => [v]), z.array(item)])
/** "key:value" filters on attributes. */
export const keyValue = z.string().max(1024).regex(/^[^:]+:/, 'must look like key:value')

export type Window = { from: number; to: number }
/** from and to: by default the last `fallback` ms, at most `max` ms long (a function: read at each request). */
export const windowSchema = (fallback: number, max: number | (() => number), tooLong: string | (() => string)) =>
  z
    .object({ from: isoTime.optional(), to: isoTime.optional() })
    .transform((w): Window => {
      const to = w.to ?? Date.now()
      return { to, from: w.from ?? to - fallback }
    })
    .refine((w) => w.from < w.to, { path: ['from'], message: 'must be before to' })
    .superRefine((w, ctx) => {
      const limit = typeof max === 'function' ? max() : max
      if (w.to - w.from > limit) ctx.addIssue({ code: 'custom', path: ['from'], message: typeof tooLong === 'function' ? tooLong() : tooLong })
    })
