import { z } from 'zod'
import { fitsItsPeriod, type Repeat, repeatFields } from '../../lib/repeat.ts'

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
  /**
   * A host name of your own that serves this page at its root (status.example.com), once its DNS points at
   * Opklar; HTTPS for it is your proxy's. Empty: only /status/<slug>.
   */
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .max(253)
    .regex(/^$|^(?=.*[a-z])([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, 'a host name such as status.example.com')
    .default(''),
  /** Whether visitors may subscribe by email to incident and maintenance posts. */
  subscriptions: z.boolean().default(false),
})
export type PageSpec = z.infer<typeof pageSchema>
export type Page = PageSpec & { id: string; project: string }

// ---------- incidents and maintenance ----------

export const INCIDENT_STATUSES = ['investigating', 'identified', 'monitoring', 'resolved'] as const
const message = z.string().trim().min(1).max(2000)
const components = z.array(z.string().max(64)).max(30).default([])
const iso = z.iso.datetime({ offset: true })

export const incidentSchema = z.object({
  kind: z.literal('incident'),
  title: z.string().trim().min(1).max(200),
  impact: z.enum(['minor', 'major']),
  components,
  status: z.enum(INCIDENT_STATUSES).default('investigating'),
  message,
})
export const maintenanceSchema = z
  // Daily or weekly from the first window (UTC), until an optional last start: a patch night every Tuesday.
  .object({ kind: z.literal('maintenance'), title: z.string().trim().min(1).max(200), components, starts_at: iso, ends_at: iso, message, ...repeatFields })
  .refine((m) => Date.parse(m.ends_at) > Date.parse(m.starts_at), { path: ['ends_at'], message: 'must be after the start' })
  .refine((m) => Date.parse(m.ends_at) - Date.parse(m.starts_at) <= 7 * 86_400_000, { path: ['ends_at'], message: 'a window is at most 7 days' })
  .refine(fitsItsPeriod, { path: ['ends_at'], message: 'a repeating window must be shorter than how often it repeats' })
export const noticeSchema = z.discriminatedUnion('kind', [incidentSchema, maintenanceSchema])
/** A later update: an incident's new status and what is known; a maintenance window only says what is happening. */
export const updateSchema = z.object({ status: z.enum(INCIDENT_STATUSES).optional(), message })

export type Update = { at: string; status?: (typeof INCIDENT_STATUSES)[number]; message: string }
export type Notice = {
  id: string
  page_id: string
  kind: 'incident' | 'maintenance'
  title: string
  impact?: 'minor' | 'major'
  components: string[]
  starts_at?: string
  ends_at?: string
  /** Maintenance that comes round again, from starts_at, until an optional last start. */
  repeat?: Repeat
  until?: string | null
  created_at: string
  /** Oldest first. */
  updates: Update[]
}
