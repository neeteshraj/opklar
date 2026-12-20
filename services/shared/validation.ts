import type { z } from 'zod'

/** An error the API answers with: its status code and message go to the client (500s are hidden). */
export const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode })
export const problems = (err: z.ZodError) => err.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; ')

/** Validates input against a schema, answering 400 with every problem found. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input)
  if (!result.success) throw fail(400, problems(result.error))
  return result.data
}
