import type { z } from 'zod'

export const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode })
export const problems = (err: z.ZodError) => err.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; ')
