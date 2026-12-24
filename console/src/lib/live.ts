import { useSyncExternalStore } from 'react'

// Live mode: while on, every time range slides with the clock and the page refreshes each `every` seconds.
// It lasts for the browser session, across pages, and pauses while the tab is hidden.
const KEY = 'opklar.live'
export const LIVE_EVERY = [5, 10, 30, 60] as const

let every = Number(sessionStorage.getItem(KEY)) || 0
let now = Date.now()
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()
const notify = () => {
  for (const l of listeners) l()
}
const tick = () => {
  now = Date.now()
  notify()
}
function schedule() {
  clearInterval(timer)
  timer = every && !document.hidden ? setInterval(tick, every * 1000) : undefined
}
document.addEventListener('visibilitychange', () => {
  schedule()
  // Back on the tab: catch up at once rather than at the next tick.
  if (!document.hidden && every) tick()
})
schedule()

/** Turns live mode on (seconds between refreshes) or off (0). */
export function setLive(seconds: number) {
  every = seconds
  // Off is remembered too, so a "start live" preference does not switch it back on in this session.
  sessionStorage.setItem(KEY, String(seconds))
  now = Date.now()
  schedule()
  notify()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
const snapshot = () => `${every}|${now}`

/** Live mode as it stands: seconds between refreshes (0 when off), and the moment of the latest tick. */
export function useLive() {
  const [e, n] = useSyncExternalStore(subscribe, snapshot).split('|').map(Number) as [number, number]
  return { every: e, now: n }
}
