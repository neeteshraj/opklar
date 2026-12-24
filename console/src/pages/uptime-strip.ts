// The strip a check is drawn as: one small bar for each stretch of time, coloured by what came back in it.
import type { Tone } from '../components/kit.tsx'
import { formatTime } from '../lib/display.ts'
import { duration, percent } from '../lib/format.ts'

/** What came back in one bucket of the server's; `n` and `failed` are counts, or 1 and the share that failed. */
export type Bar = { t: number; n: number; failed: number; avg_ms: number | null }
export type Slot = { from: number; tone: Tone; says: string }

/** The bars to draw: `count` of `step` ms, the last one the stretch we are in. */
type Window = {
  step: number
  count: number
  /** How long an answer stands before the next is late, in ms. */
  reach: number
  /** Since when it has been up without a break, in ms: what stood before the first answer we have. */
  upSince?: number
  now?: number
}

/**
 * Red: nothing passed. Amber: some of it failed, or it was slow, which is twice as long as usual and noticeable. Grey: no
 * answer. Where nothing was due the answer before still stands: a job that reports once a night is not unknown all day.
 */
export function slotsOf(bars: Bar[], { step, count, reach, upSince = Number.POSITIVE_INFINITY, now = Date.now() }: Window): Slot[] {
  const answered = bars.filter((b) => b.n)
  const times = answered.flatMap((b) => b.avg_ms ?? []).sort((a, b) => a - b)
  const usual = times[times.length >> 1] ?? 0
  const start = (Math.floor(now / step) - count + 1) * step
  return Array.from({ length: count }, (_, i) => {
    const from = start + i * step
    const at = formatTime(from, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    const inside = answered.filter((b) => b.t >= from && b.t < from + step)
    if (!inside.length) {
      const before = answered.findLast((b) => b.t < from)
      const stands = before ? from < before.t + reach : from >= upSince && (answered[0]?.t ?? now) - from < reach
      return { from, tone: !stands ? 'grey' : before && before.failed === before.n ? 'red' : 'green', says: `${at}: ${stands ? 'nothing due' : 'no answer'}` }
    }
    const n = inside.reduce((a, b) => a + b.n, 0)
    const failed = inside.reduce((a, b) => a + b.failed, 0)
    const slowest = Math.max(...inside.map((b) => b.avg_ms ?? 0))
    const slow = slowest > usual * 2 && slowest > usual + 200
    return {
      from,
      tone: failed === n ? 'red' : failed || slow ? 'amber' : 'green',
      says: `${at}: ${failed === n ? 'all failed' : failed ? `${percent(failed / n)} failed` : slow ? `slow, ${duration(slowest)}` : 'all passed'}`,
    }
  })
}
