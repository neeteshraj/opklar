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
export const displayHour12 = () => hour12

/** Formats a time in the chosen zone and clock. */
export function formatTime(t: number | Date, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: zone, ...((options.hour || options.timeStyle) && { hour12 }) }).format(t)
}
