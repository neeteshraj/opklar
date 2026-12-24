// An on-call schedule as an iCalendar feed (RFC 5545), covers included, for any calendar to subscribe to.
import { onCall, type Schedule } from './oncall.ts'

const DAY = 86_400_000
/** What the feed holds: two weeks back, so a week just ended stays, and three months ahead. */
const BACK = 14 * DAY
const AHEAD = 90 * DAY

export type Shift = { who: string; from: number; to: number; covering: string | null; reason: string }

/** Who is on call from `from` to `to`, shift by shift: a new one at each hand-over, and where a cover starts or ends. */
export function shifts(s: Schedule, from: number, to: number): Shift[] {
  const period = s.rotation === 'daily' ? DAY : 7 * DAY
  const first = Date.parse(`${s.start}T${String(s.handoff_hour).padStart(2, '0')}:00:00Z`)
  // From the hand-over before `from`, so a shift keeps its start (and its identity) as time passes.
  const begin = first + Math.floor((from - first) / period) * period
  const handovers = new Set<number>()
  for (let at = begin; at < to; at += period) handovers.add(at)
  const covers = s.overrides.flatMap((o) => [Date.parse(o.from), Date.parse(o.to)]).filter((at) => at > begin && at < to)
  const edges = [...new Set([...handovers, ...covers])].sort((a, b) => a - b)
  const out: Shift[] = []
  edges.forEach((at, i) => {
    const now = onCall(s, at)
    const last = out.at(-1)
    const end = edges[i + 1] ?? begin + handovers.size * period
    // One cover ending inside another changes nothing: the same person is still on.
    if (last && !handovers.has(at) && last.who === now.current && last.reason === (now.override?.reason ?? '')) last.to = end
    else out.push({ who: now.current, from: at, to: end, covering: now.override?.standing_in_for ?? null, reason: now.override?.reason ?? '' })
  })
  return out.filter((x) => x.to > from)
}

const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, '')
const plain = (text: string) => text.replace(/[\\;,]/g, '\\$&').replace(/\r?\n|\r/g, '\\n')

/** Lines are at most 75 bytes; a longer one goes on after a line break and a space, never inside a character. */
function fold(line: string) {
  let out = ''
  let size = 0
  for (const c of line) {
    const bytes = Buffer.byteLength(c)
    if (size + bytes > 75) {
      out += '\r\n '
      size = 1
    }
    out += c
    size += bytes
  }
  return out
}

/** The feed. With `who`, only that person's shifts. */
export function calendar(saved: Schedule, who?: string, now = Date.now()) {
  // Schedules saved before covers existed have none.
  const s = { ...saved, overrides: saved.overrides ?? [] }
  const mine = who?.toLowerCase()
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Opklar//On-call//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${plain(`On call: ${s.name}`)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H']
  for (const x of shifts(s, now - BACK, now + AHEAD)) {
    if (mine && x.who.toLowerCase() !== mine) continue
    lines.push(
      'BEGIN:VEVENT',
      // As it was when Opklar was called Oriel: by another id a calendar would show the shift twice.
      `UID:${s.id}-${x.from}@oriel`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(x.from)}`,
      `DTEND:${stamp(x.to)}`,
      `SUMMARY:${plain(`${x.who} on call: ${s.name}`)}`,
      ...(x.covering ? [`DESCRIPTION:${plain(`Covering for ${x.covering}${x.reason ? `: ${x.reason}` : ''}`)}`] : []),
      // Being on call does not make someone busy all week.
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    )
  }
  return `${[...lines, 'END:VCALENDAR'].map(fold).join('\r\n')}\r\n`
}
