import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import uPlot from 'uplot'
import { displayVersion, displayZone, formatTime, hourOf, onDisplayChange } from '@/lib/display'
import { fmt } from '@/lib/format'
import { useTheme } from '@/lib/theme'
import { isWhole } from '@/lib/time'
import { cn } from '@/lib/utils'

export type ChartSeries = { label: string; color: string; values: (number | null)[]; dashed?: boolean }
/** Something that happened at one moment, such as a deployment: a line down the chart with a flag. `at` is in seconds. */
export type ChartMarker = { at: number; label: string; bad?: boolean }

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
const resolveColor = (c: string) => (c.startsWith('var(') ? css(c.slice(4, -1)) : c)
const ruler = document.createElement('canvas').getContext('2d')!

/** Midnight as the person's clock prints it, to tell where a day begins. */
const midnight = () => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: 'numeric', ...hourOf() }).format(new Date(2026, 0, 1))

/** What stands under a mark on the axis: "14:30", and the day where a new one begins. */
function tick(t: number, every: number) {
  const day = every >= 86_400 || formatTime(t * 1000, { hour: 'numeric', minute: 'numeric' }) === midnight()
  return formatTime(t * 1000, day ? { month: 'short', day: 'numeric' } : { hour: '2-digit', minute: '2-digit', ...(every < 60 && { second: '2-digit' }) })
}

/**
 * How far apart two values may be and still be joined, in points: the usual distance between them and half as much
 * again. A source that reports every other minute is a line, and one that was silent for ten minutes has a gap.
 */
function reach(d: ArrayLike<number | null | undefined>) {
  const steps: number[] = []
  for (let i = 0, last = -1; i < d.length; i++) {
    if (d[i] == null) continue
    if (last >= 0) steps.push(i - last)
    last = i
  }
  return (steps.sort((a, b) => a - b)[steps.length >> 1] ?? 1) * 1.5
}
/** Values with nobody near enough to be joined to. */
const isolated: uPlot.Series.Points.Filter = (u, seriesIdx) => {
  const d = u.data[seriesIdx]!
  const at: number[] = []
  for (let i = 0; i < d.length; i++) if (d[i] != null) at.push(i)
  const far = reach(d)
  return at.filter((i, n) => (n === 0 || i - at[n - 1]! > far) && (n === at.length - 1 || at[n + 1]! - i > far)) // null would mean every point
}
const gaps: uPlot.Series.GapsRefiner = (u, seriesIdx, _from, _to, found) => {
  const xs = u.data[0]
  const longest = reach(u.data[seriesIdx]!) * ((u.valToPos(xs.at(-1)!, 'x', true) - u.valToPos(xs[0]!, 'x', true)) / Math.max(1, xs.length - 1))
  return found.filter(([a, b]) => b - a > longest + 1)
}

/**
 * Where the name of a limit can stand without lying on a line or across a marker: beyond the limit, over the first
 * stretch long enough where nothing passes it. Where there is none, on the near side (`clear` is false), unless that is
 * too thin for a name, as under a limit just above the floor: then beyond it after all, where the most room is.
 */
function roomFor(u: uPlot, limit: { value: number; label: string; below?: boolean }, marks: number[]) {
  ruler.font = `12px ${getComputedStyle(document.body).fontFamily}`
  const needs = ruler.measureText(limit.label).width + 6
  const [xs, ...lines] = u.data
  const end = u.over.clientWidth
  const x = (i: number) => (i < 0 ? 0 : i < xs.length ? u.valToPos(xs[i]!, 'x') : end)
  const taken = marks.map((m) => [m - 2, m + 8])
  for (let i = 0; i < xs.length; i++) if (lines.some((ys) => ys?.[i] != null && (limit.below ? ys[i]! < limit.value : ys[i]! > limit.value))) taken.push([x(i - 1), x(i + 1)])
  let [at, best, room] = [0, 0, 0]
  for (const [from, to] of [...taken.sort((a, b) => a[0]! - b[0]!), [end, end]]) {
    if (from! - at >= needs) return { at: Math.round(at), clear: true }
    if (from! - at > room) [best, room] = [at, from! - at]
    at = Math.max(at, to!)
  }
  const y = u.valToPos(limit.value, 'y')
  return (limit.below ? y : u.over.clientHeight - y) < 20 ? { at: Math.max(0, Math.round(Math.min(best, end - needs))), clear: true } : { at: 0, clear: false }
}

/** A mark on the axis needs no zeros after the point: "2 s", not "2.00 s". */
const mark = (v: number, format: (v: number) => string) => (v === 0 ? '0' : format(v).replace(/(\.\d*?)0+(?=\D|$)/, '$1').replace(/\.(?=\D|$)/, ''))
/** Steps for bytes: 64, 128, 256 MB, where steps of ten would read 95.4 and 191 MB. */
const BINARY = Array.from({ length: 60 }, (_, n) => 2 ** n)
const DECIMAL = Array.from({ length: 120 }, (_, n) => Number(`${[1, 2, 2.5, 5][n % 4]}e${Math.floor(n / 4) - 12}`))
/** Steps for what comes in whole ones: there is no half an error. */
const WHOLE = DECIMAL.filter(Number.isInteger)

/**
 * Values over time, on uPlot: thousands of points stay smooth. One line is ink on a light ground, with its value in
 * large above it; several have their keys and values below. What is under the pointer shows there, and the time in a
 * flag at the pointer, never in a box over the data.
 */
export function TimeSeries({
  times,
  range,
  series: all,
  label,
  quiet = false,
  height = 200,
  format,
  bars = false,
  sums = false,
  markers = [],
  limit,
  keys = all.length,
}: {
  /** Seconds since the epoch. */
  times: number[]
  /** What was asked for. With it, a step that is only partly in it or still filling is counted in the sums, but not drawn. */
  range?: { from: number; to: number }
  series: ChartSeries[]
  /** What a single line is, on the left of its value, where nothing above the chart says so. */
  label?: string
  /** A single line's value shows only under the pointer: something above already says how it stands. Without a `label` it is in the pointer's flag. */
  quiet?: boolean
  height?: number
  format: (v: number) => string
  /** Stacked bars instead of lines: each bar's height is the total, each colour a series. */
  bars?: boolean
  /** What is counted: away from the pointer each key says how many there were in all, not how many lately. */
  sums?: boolean
  markers?: ChartMarker[]
  /** A dashed line with its name; a single line is red wherever it is past it. */
  limit?: { value: number; label: string; below?: boolean }
  /** How many of several lines are named below it; the rest are counted. */
  keys?: number
}) {
  const box = useRef<HTMLDivElement>(null)
  const plot = useRef<uPlot | null>(null)
  const [cursor, setCursor] = useState<{ i: number; x: number } | null>(null)
  // Where the markers and the limit stand, in pixels of the plot; set whenever it is drawn.
  const [place, setPlace] = useState<{ marks: number[]; limit: number | null; at: number; clear: boolean; width: number }>({ marks: [], limit: null, at: 0, clear: true, width: 0 })
  const { resolved } = useTheme()
  // Callers pass format inline; a ref keeps that from rebuilding the chart on every render.
  const display = useSyncExternalStore(onDisplayChange, displayVersion)
  const formatRef = useRef(format)
  formatRef.current = format
  const markersRef = useRef(markers)
  markersRef.current = markers
  const step = times.length > 1 ? times[1]! - times[0]! : 60
  const series = useMemo(() => {
    const whole = range && times.map((t) => isWhole(t, step, range))
    // The very first data has no whole step yet: better a part of one than nothing.
    if (!whole || !all.some((s) => s.values.some((v, i) => v && whole[i]))) return all
    return all.map((s) => ({ ...s, values: s.values.map((v, i) => (whole[i] ? v : null)) }))
  }, [times, all, step, range?.from, range?.to])
  const one = series.length === 1
  // The last is drawn first, so that the first lies on top. Bars are stacked: each stands at the running total of
  // those before it, and the shorter ones paint over the taller. The keys read each series' own values from `series`.
  const data = useMemo(() => {
    const running = times.map(() => 0)
    const stacked = series.map((s) => (bars ? s.values.map((v, i) => (v == null ? null : (running[i]! += v))) : s.values))
    return [times, ...stacked.reverse()] as uPlot.AlignedData
  }, [times, series, bars])
  const drawn = [...series].reverse()

  useEffect(() => {
    const el = box.current
    if (!el) return
    // Whole pixels only: uPlot reads the digits just before "px", and took 10.5 for 5.
    const font = `12px ${getComputedStyle(document.body).fontFamily}`
    const axis: uPlot.Axis = { stroke: css('--faint'), font, ticks: { show: false } }
    // Red on the wrong side of the limit, the line's own colour on the right one: two flat colours, one edge.
    const past = (u: uPlot, own: string, bad: string) => {
      if (!limit) return own
      const { top, height: h } = u.bbox
      const edge = Math.min(1, Math.max(0, (u.valToPos(limit.value, 'y', true) - top) / h))
      const g = u.ctx.createLinearGradient(0, top, 0, top + h)
      const [above, below] = limit.below ? [own, bad] : [bad, own]
      for (const [at, c] of [[0, above], [edge, above], [edge, below], [1, below]] as const) g.addColorStop(at, c)
      return g
    }
    const opts: uPlot.Options = {
      width: el.clientWidth,
      height,
      padding: [6, 0, 0, 0],
      cursor: {
        y: false,
        drag: { x: false, y: false },
        points: bars ? { show: false } : { size: 9, width: 2, stroke: () => css('--background') },
        // The line stands on a value, not between two. Where everything is drawn larger or smaller (a preference), the
        // pointer counts in other pixels than the chart: its place is taken from the event, as a share of the width.
        move: (u, left, top) => {
          if (left < 0 || !u.cursor.event) return [left, top]
          const x = ((u.cursor.event.clientX - u.rect.left) / u.rect.width) * u.over.clientWidth
          const at = u.data[0][u.posToIdx(x)]
          return [at == null ? x : u.valToPos(at, 'x'), top]
        },
      },
      legend: { show: false },
      // The marks stand on whole hours and days of the person's own zone.
      tzDate: (ts) => {
        const zone = displayZone()
        return zone ? uPlot.tzDate(new Date(ts * 1000), zone) : new Date(ts * 1000)
      },
      scales: { x: { time: true, range: (u, min, max) => { const half = bars ? ((u.data[0][1] ?? 0) - (u.data[0][0] ?? 0)) / 2 : 0; return [min - half, max + half] } }, y: { range: (_u, min, max) => [Math.min(0, min), Math.max(max, limit?.value ?? 0) > 0 ? Math.max(max, limit?.value ?? 0) * 1.12 : 1] } },
      axes: [
        {
          ...axis,
          space: 76,
          size: 26,
          gap: 8,
          grid: { show: false },
          border: { show: true, stroke: css('--input'), width: 1 },
          values: (_u, ticks, _i, _space, every) => ticks.map((t) => (t == null ? '' : tick(t, every))),
          // One that would be cut at either end is left out.
          filter: (u, splits, _i, _space, every) => {
            ruler.font = font
            return splits.map((s) => { const [x, half] = [u.valToPos(s, 'x'), ruler.measureText(tick(s, every)).width / 2]; return x < half || x > u.over.clientWidth - half ? null : s }) as number[]
          },
        },
        {
          ...axis,
          // On the right, as on a clock or a phone: the line begins where the text above it does.
          side: 1,
          space: 46,
          gap: 8,
          grid: { stroke: css('--grid'), width: 1 },
          incrs: (u) => (/^1\sKB(\/s)?$/.test(formatRef.current(1024)) ? BINARY : u.data.slice(1).every((ys) => Array.from(ys).every((v) => v == null || Number.isInteger(v))) ? WHOLE : DECIMAL),
          // One unit from floor to ceiling: 0.5/s beside 1/s, not 30/min.
          values: (_u, ticks) => ((names) => (names.some((n) => n.endsWith('/s')) ? names.map((n, i) => (n.endsWith('/min') ? `${fmt(ticks[i])}/s` : n)) : names))(ticks.map((t) => mark(t, formatRef.current))),
          size: (_u, values) => {
            ruler.font = font
            return Math.ceil(Math.max(24, ...(values ?? []).map((v) => ruler.measureText(String(v)).width))) + 8
          },
        },
      ],
      series: [
        {},
        ...drawn.map((s) => {
          const color = resolveColor(s.color)
          if (bars) return { label: s.label, stroke: color, width: 0, fill: color, paths: uPlot.paths.bars!({ size: [0.74, 34], radius: 0.18 }), points: { show: false } } satisfies uPlot.Series
          return {
            label: s.label,
            stroke: one ? (u: uPlot) => past(u, color, css('--red')) : color,
            width: 2,
            dash: s.dashed ? [4, 4] : undefined,
            fill: one ? (u: uPlot) => past(u, `${color}0d`, `${css('--red')}2b`) : undefined,
            // Lines join neighbouring values only; a value with gaps on both sides is drawn as a dot.
            points: { show: true, size: 5, filter: isolated },
            spanGaps: false,
            gaps,
          } satisfies uPlot.Series
        }),
      ],
      hooks: {
        setCursor: [(u) => setCursor(u.cursor.idx == null || (u.cursor.left ?? -1) < 0 ? null : { i: u.cursor.idx, x: u.valToPos(u.data[0][u.cursor.idx]!, 'x') })],
        draw: [
          (u) => {
            const marks = markersRef.current.map((m) => Math.round(u.valToPos(m.at, 'x')))
            const next = { marks, limit: limit ? Math.round(u.valToPos(limit.value, 'y')) : null, ...(limit ? roomFor(u, limit, marks) : { at: 0, clear: true }), width: u.over.clientWidth }
            setPlace((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next))
          },
        ],
      },
    }
    plot.current = new uPlot(opts, data, el)
    const observer = new ResizeObserver(() => el.clientWidth && plot.current?.setSize({ width: el.clientWidth, height }))
    observer.observe(el)
    return () => {
      observer.disconnect()
      plot.current?.destroy()
      plot.current = null
    }
    // Rebuilt when the shape or theme changes; data alone goes through setData below.
  }, [series.length, height, resolved, bars, series.map((s) => s.label + s.color).join(), display, limit?.value, limit?.below])

  useEffect(() => {
    plot.current?.setData(data)
  }, [data])

  const markerKey = markers.map((m) => `${m.at}${m.label}${m.bad}`).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: redraws when the markers change; they are read through the ref.
  useEffect(() => {
    plot.current?.redraw(false)
  }, [markerKey])

  // Away from the pointer, each series shows its latest value: the newest bucket is often still empty.
  const value = (s: ChartSeries, i: number) => {
    const v = cursor ? s.values[cursor.i] : sums ? all[i]!.values.reduce<number>((n, x) => n + (x ?? 0), 0) : s.values.findLast((x) => x != null)
    return v == null ? '–' : format(v)
  }
  const span = (times.at(-1) ?? 0) - (times[0] ?? 0)
  // Near the pointer: markers within about a bucket of it, so a thin line is easy to land on.
  const near = Math.max(step, span / 100)
  const at = cursor ? times[cursor.i]! : null
  const when = at === null ? '' : formatTime(at * 1000, { ...(span > 86_400 && { month: 'short', day: 'numeric' }), hour: '2-digit', minute: '2-digit', ...(step < 60 && { second: '2-digit' }) })
  const flags = markers.map((m, i) => ({ ...m, x: place.marks[i] ?? -1 })).filter((m) => m.x >= 0 && m.x <= place.width).sort((a, b) => a.x - b.x)
  // A flag needs room: on a small chart, or where it would cover the one before, it is only a line, and named at the pointer.
  let taken = Number.NEGATIVE_INFINITY
  const named = flags.map((m) => {
    ruler.font = `500 12px ${getComputedStyle(document.body).fontFamily}`
    const w = ruler.measureText(m.label).width + 18
    const left = m.x + w > place.width
    const [from, to] = left ? [m.x - w, m.x] : [m.x, m.x + w]
    const room = height >= 180 && from > taken + 4 && from >= 0
    if (room) taken = to
    return { ...m, left, room }
  })
  const here = at === null ? [] : markers.filter((m) => Math.abs(m.at - at) <= near)
  const alone = one && quiet && !label

  return (
    <div className="min-w-0">
      {one && !alone && (
        <div className="num flex items-baseline gap-2 pb-2">
          {label && <span className="mr-auto min-w-0 truncate pr-4 text-muted-foreground">{label}</span>}
          <span className={cn('text-xl font-semibold tracking-[-0.02em] whitespace-nowrap', quiet && at === null && 'invisible')}>{value(series[0]!, 0)}</span>
          <span className={cn('text-sm whitespace-nowrap text-muted-foreground', quiet && at === null && 'invisible')}>{at === null ? (sums ? 'in all' : 'latest') : `at ${when}`}</span>
        </div>
      )}
      <div className="relative" style={{ height }} onPointerLeave={() => setCursor(null)}>
        <div ref={box} className="size-full" role="img" aria-label={`Chart over time, ${sums ? 'in all' : 'latest values'}: ${series.map((s, i) => `${s.label} ${value(s, i)}`).join(', ')}`} />
        {place.limit !== null && limit && (
          <div className="pointer-events-none absolute left-0 border-t border-dashed border-red" style={{ top: place.limit + 6, width: place.width }} aria-hidden>
            <span className={cn('absolute z-1 rounded-sm bg-background/80 pr-1 text-xs whitespace-nowrap text-muted-foreground', !!limit.below === place.clear ? 'top-1' : 'bottom-1')} style={{ left: place.at }}>{limit.label}</span>
          </div>
        )}
        {named.map((m) => (
          <div key={m.at + m.label} className={cn('pointer-events-none absolute top-0 bottom-[26px] border-l-[1.5px]', m.bad ? 'border-error' : 'border-foreground')} style={{ left: m.x - 0.75 }} aria-hidden>
            {m.room && !(cursor && here.length) && (
              <span className={cn('absolute top-0 z-1 px-2 py-1 text-xs font-medium whitespace-nowrap text-background', m.left ? '-right-px rounded-md rounded-tr-none' : '-left-px rounded-md rounded-tl-none', m.bad ? 'bg-error' : 'bg-foreground')}>{m.label}</span>
            )}
          </div>
        ))}
        {cursor && (
          <div className="num pointer-events-none absolute top-0 z-10 grid gap-0.5 rounded-md bg-foreground px-2 py-1 text-xs font-medium whitespace-nowrap text-background" style={cursor.x > place.width / 2 ? { right: `calc(100% - ${cursor.x - 6}px)` } : { left: cursor.x + 6 }} aria-hidden>
            {when}
            {alone && <span>{value(series[0]!, 0)}</span>}
            {here.map((m) => <span key={m.at + m.label}>{m.label}</span>)}
          </div>
        )}
      </div>
      {!one && (
        <div className="num flex flex-wrap items-center gap-x-6 gap-y-1.5 pt-2 text-sm text-muted-foreground">
          {series.slice(0, keys).map((s, i) => (
            <span key={s.label} className="inline-flex min-w-0 items-center gap-2">
              <span className="size-[9px] shrink-0 rounded-full" style={{ background: s.color, opacity: s.dashed ? 0.5 : 1 }} />
              <span className="truncate font-medium text-foreground">{s.label}</span>
              {value(s, i)}
            </span>
          ))}
          {series.length > keys && <span>and {series.length - keys} more</span>}
        </div>
      )}
    </div>
  )
}
