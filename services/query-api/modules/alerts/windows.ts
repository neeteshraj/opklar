// Silence windows: planned quiet, set ahead of time, for chosen services or every rule. Pure, so tested apart.
import { z } from 'zod'

const DAY = 86_400_000

export const windowSchema = z
  .strictObject({
    /** Why: shown on every rule it silences. */
    reason: z.string().trim().min(1).max(200),
    starts_at: z.iso.datetime({ offset: true }),
    ends_at: z.iso.datetime({ offset: true }),
    /** Rules about these services (by their query, or where they breach); empty: every rule. */
    services: z.array(z.string().trim().min(1).max(256)).max(50).default([]),
  })
  .refine((w) => Date.parse(w.ends_at) > Date.parse(w.starts_at), { path: ['ends_at'], message: 'must be after the start' })
  .refine((w) => Date.parse(w.ends_at) - Date.parse(w.starts_at) <= 7 * DAY, { path: ['ends_at'], message: 'a window is at most 7 days' })
export type WindowSpec = z.infer<typeof windowSchema>
export type SilenceWindow = WindowSpec & { id: string; created_by: string; created_at: string }

/** The window silencing a rule about these services now, the one ending last when several do; else null. */
export function activeWindow(windows: SilenceWindow[], services: Set<string>, now = Date.now()): SilenceWindow | null {
  let found: SilenceWindow | null = null
  for (const w of windows) {
    if (Date.parse(w.starts_at) > now || Date.parse(w.ends_at) <= now) continue
    if (w.services.length && !w.services.some((s) => services.has(s))) continue
    if (!found || Date.parse(w.ends_at) > Date.parse(found.ends_at)) found = w
  }
  return found
}

/** Upcoming and active windows, then ended ones from the last week, newest first; older ones are dropped. */
export function listed(windows: SilenceWindow[], now = Date.now()) {
  return windows
    .filter((w) => Date.parse(w.ends_at) > now - 7 * DAY)
    .sort((a, b) => Number(Date.parse(a.ends_at) <= now) - Number(Date.parse(b.ends_at) <= now) || Date.parse(a.starts_at) - Date.parse(b.starts_at))
}
