import { z } from 'zod'

/** A page's search, as its URL holds it: filters, query text and time range. */
const search = z
  .record(z.string().max(64), z.unknown())
  .refine((s) => JSON.stringify(s).length <= 4096, { message: 'at most 4 KB' })

export const viewSchema = z.strictObject({
  page: z.enum(['logs', 'traces', 'exceptions']),
  name: z.string().trim().min(1).max(100),
  search,
})
export const listQuery = z.object({ page: viewSchema.shape.page })

export type ViewSpec = z.infer<typeof viewSchema>
