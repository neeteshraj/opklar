// Windows that come round again: a patch night every Tuesday, a nightly backup slot. A window has its first
// start and end and how often it repeats (in UTC), until an optional last date. Shared by alert silence windows
// and status pages' maintenance. Pure, so tested apart.
import { z } from 'zod'

export const REPEATS = ['none', 'daily', 'weekly'] as const
export type Repeat = (typeof REPEATS)[number]
const PERIOD: Record<Exclude<Repeat, 'none'>, number> = { daily: 86_400_000, weekly: 7 * 86_400_000 }

/** The fields a repeating window adds: how often, and the last time one may start (none: for ever). */
export const repeatFields = { repeat: z.enum(REPEATS).default('none'), until: z.iso.datetime({ offset: true }).nullable().default(null) }
/** A window shorter than how often it repeats: otherwise it never ends. */
export const fitsItsPeriod = (w: { starts_at: string; ends_at: string; repeat: Repeat }) => w.repeat === 'none' || Date.parse(w.ends_at) - Date.parse(w.starts_at) < PERIOD[w.repeat]

/**
 * The occurrence that matters at `now`: the one under way, else the next, else (the series over) the last.
 * A window that does not repeat is itself.
 */
export function occurrence(w: { starts_at: string; ends_at: string; repeat?: Repeat; until?: string | null }, now: number): { starts_at: string; ends_at: string } {
  if (!w.repeat || w.repeat === 'none') return { starts_at: w.starts_at, ends_at: w.ends_at }
  const period = PERIOD[w.repeat]
  const first = Date.parse(w.starts_at)
  const length = Date.parse(w.ends_at) - first
  let start = first + Math.max(0, Math.floor((now - first) / period)) * period
  if (now >= start + length) start += period
  // The last start on or before `until`.
  if (w.until) start = Math.min(start, first + Math.max(0, Math.floor((Date.parse(w.until) - first) / period)) * period)
  return { starts_at: new Date(start).toISOString(), ends_at: new Date(start + length).toISOString() }
}

/** The window as it stands at `now`: its occurrence's times in place of the first one's. */
export const asOf = <T extends { starts_at: string; ends_at: string; repeat?: Repeat; until?: string | null }>(w: T, now: number): T => ({ ...w, ...occurrence(w, now) })
