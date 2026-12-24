// How times read everywhere in the console: the person's time zone and 12- or 24-hour clock, from their
// preferences. Kept here, outside React, so plain formatters and chart axes read the same values.
let zone: string | undefined
let hour12 = false
let version = 0
const listeners = new Set<() => void>()

export function setDisplay(next: { timezone?: string; clock?: '24h' | '12h' }) {
  if (zone === next.timezone && hour12 === (next.clock === '12h')) return
  zone = next.timezone
  hour12 = next.clock === '12h'
  version++
  for (const l of listeners) l()
}
/** Changes whenever the zone or clock does: for components that must redraw, such as chart axes. */
export const displayVersion = () => version
export const onDisplayChange = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const displayZone = () => zone
/** 24 hours from 00 to 23: `hour12: false` alone prints 24:05 just after midnight in some languages. */
export const hourOf = (): Intl.DateTimeFormatOptions => (hour12 ? { hour12 } : { hourCycle: 'h23' })

/** A time as a datetime-local field holds it, in the chosen zone: "2026-12-24T20:00". (Swedish writes its dates that way.) */
export const toField = (t: number) => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: zone }).format(t).replace(' ', 'T')
/** And back; NaN for a field that is empty. */
export function fromField(text: string) {
  const asUtc = Date.parse(`${text}Z`)
  if (Number.isNaN(asUtc)) return asUtc
  const ahead = (t: number) => Date.parse(`${toField(t)}Z`) - Math.floor(t / 60_000) * 60_000
  // Asked twice, because the zone's distance to UTC may change between the two times.
  return asUtc - ahead(asUtc - ahead(asUtc))
}

/** Formats a time in the chosen zone and clock. */
export function formatTime(t: number | Date, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: zone, ...((options.hour || options.timeStyle) && hourOf()) }).format(t)
}
