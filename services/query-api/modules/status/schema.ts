import { z } from 'zod'

export const pageSchema = z.object({
  title: z.string().trim().min(1).max(120),
  /** The page's address: /status/<slug>. */
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/, '3 to 50 lowercase letters, digits and dashes'),
  description: z.string().trim().max(500).default(''),
  /** The checks shown, each under the name the public sees: never its address. */
  components: z
    .array(z.object({ check_id: z.string().max(64), name: z.string().trim().min(1).max(120) }))
    .min(1, 'choose at least one check')
    .max(30),
})
export type PageSpec = z.infer<typeof pageSchema>
export type Page = PageSpec & { id: string; project: string }
