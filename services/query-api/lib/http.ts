// Request parsing and errors, shared by every module's routes.
import { z } from 'zod'

/** An error the API answers with: its status code and message go to the client (500s are hidden). */
export const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode })
export const problems = (err: z.ZodError) => err.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; ')

/** Validates input against a schema, answering 400 with every problem found. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input)
  if (!result.success) throw fail(400, problems(result.error))
  return result.data
}

export const HOUR = 3_600_000
export const DAY = 24 * HOUR
/** An ISO 8601 time with an offset, as milliseconds since the epoch. */
export const isoTime = z.iso.datetime({ offset: true }).transform((t) => Date.parse(t))
/** A query parameter that may be given once or repeated: always an array. */
export const repeated = <T extends z.ZodType>(item: T) => z.union([item.transform((v) => [v]), z.array(item)])
/** "key:value" filters on attributes. */
export const keyValue = z.string().max(1024).regex(/^[^:]+:/, 'must look like key:value')

export type Window = { from: number; to: number }
/** from and to: by default the last `fallback` ms, at most `max` ms long. */
export const windowSchema = (fallback: number, max: number, tooLong: string) =>
  z
    .object({ from: isoTime.optional(), to: isoTime.optional() })
    .transform((w): Window => {
      const to = w.to ?? Date.now()
      return { to, from: w.from ?? to - fallback }
    })
    .refine((w) => w.from < w.to, { path: ['from'], message: 'must be before to' })
    .refine((w) => w.to - w.from <= max, { path: ['from'], message: tooLong })
