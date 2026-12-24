// What the player works out from a recording, apart from the page: the shape of the window, how much was done when, where to go on.
import type { Recording, RecordedEvent } from '../lib/replay.ts'

/** The parts of rrweb's events read here: the type of each, and where one that changed something came from. */
const META = 4
const CHANGE = 3
const FROM = { mouse: 1, press: 2, scroll: 3, resize: 4, input: 5, touch: 6 }
const CLICK = 2
type Moved = NonNullable<RecordedEvent['data']> & { positions?: { x: number; y: number; timeOffset: number }[]; id?: number; y?: number }

/** The recorded window at its largest: people resize theirs, and the bar of a phone's browser comes and goes. */
export function windowOf(events: RecordedEvent[]) {
  const sizes = events.filter((e) => e.type === META || (e.type === CHANGE && e.data?.source === FROM.resize))
  const most = (side: 'width' | 'height') => sizes.reduce((n, e) => Math.max(n, e.data?.[side] ?? 0), 0)
  return { width: most('width') || 1280, height: most('height') || 800 }
}

/** How much was done in each slice of a recording, from 0 to 1: how far the pointer and the page were moved. A click, or something typed, counts as 300 px. */
export function movement(events: RecordedEvent[], count: number) {
  const slices = Array<number>(count).fill(0)
  const first = events[0]?.timestamp ?? 0
  const total = Math.max(1, (events.at(-1)?.timestamp ?? 0) - first)
  const add = (time: number, much: number) => {
    slices[Math.max(0, Math.min(count - 1, Math.floor(((time - first) / total) * count)))]! += much
  }
  const scrolled = new Map<number | undefined, number>()
  let x = NaN
  let y = NaN
  for (const e of events) {
    const d = e.data as Moved | undefined
    if (e.type !== CHANGE || !d) continue
    if (d.source === FROM.mouse || d.source === FROM.touch)
      for (const p of d.positions ?? []) {
        // Where it was before the first move is not known.
        add(e.timestamp + p.timeOffset, Math.hypot(p.x - x, p.y - y) || 0)
        x = p.x
        y = p.y
      }
    else if (d.source === FROM.scroll) {
      add(e.timestamp, Math.abs((d.y ?? 0) - (scrolled.get(d.id) ?? 0)))
      scrolled.set(d.id, d.y ?? 0)
    } else if (d.source === FROM.input || (d.source === FROM.press && d.type === CLICK)) add(e.timestamp, 300)
  }
  const most = Math.max(1, ...slices)
  // The root, so that a short move still shows beside a long one.
  return slices.map((s) => Math.sqrt(s / most))
}

/** Where to play on from so that nobody waits: in a pause, a second before the next thing that was done or went wrong. */
export function wake({ idle, crumbs }: Pick<Recording, 'idle' | 'crumbs'>, now: number) {
  const pause = idle.find((s) => s.from <= now && now < s.to)
  if (!pause) return now
  return Math.max(now, Math.min(pause.to, crumbs.find((c) => c.at > now)?.at ?? Infinity) - 1000)
}
