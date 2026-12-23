import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import uPlot from 'uplot'
import { displayHour12, displayVersion, displayZone, formatTime, onDisplayChange } from '@/lib/display'
import { useTheme } from '@/lib/theme'

export type ChartSeries = { label: string; color: string; values: (number | null)[]; dashed?: boolean }
/** Something that happened at one moment, such as a deploy: a line down the chart. `at` is in seconds. */
export type ChartMarker = { at: number; label: string; bad?: boolean }

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
const resolveColor = (c: string) => (c.startsWith('var(') ? css(c.slice(4, -1)) : c)

const isolated: uPlot.Series.Points.Filter = (u, seriesIdx) => {
  const d = u.data[seriesIdx]!
  const out: number[] = []
  for (let i = 0; i < d.length; i++) if (d[i] != null && d[i - 1] == null && d[i + 1] == null) out.push(i)
  return out // null would mean every point
}

/**
 * A time series chart on uPlot: thousands of points stay smooth. The values under the cursor show in the
 * legend row above the chart, not in a floating box over the data.
 */
export function TimeSeries({
  times,
  series,
  height = 200,
  format,
  area = false,
  bars = false,
  markers = [],
}: {
  /** Seconds since the epoch. */
  times: number[]
  series: ChartSeries[]
  height?: number
  format: (v: number) => string
  /** Fill under a single series. */
  area?: boolean
  /** Stacked bars instead of lines: each bar's height is the total, each colour a series. */
  bars?: boolean
  markers?: ChartMarker[]
}) {
  const box = useRef<HTMLDivElement>(null)
  const plot = useRef<uPlot | null>(null)
  const [cursor, setCursor] = useState<number | null>(null)
  const { resolved } = useTheme()
  // Callers pass format inline; a ref keeps that from rebuilding the chart on every render.
  const display = useSyncExternalStore(onDisplayChange, displayVersion)
  const formatRef = useRef(format)
  formatRef.current = format
  const markersRef = useRef(markers)
  markersRef.current = markers
  // Bars are stacked: each series is drawn at the running total of those before it, the tallest first, so the
  // shorter ones paint over it. The legend still reads each series' own values from `series`.
  const data = useMemo(() => {
    if (!bars) return [times, ...series.map((s) => s.values)] as uPlot.AlignedData
    const running = times.map(() => 0)
    const stacked = series.map((s) => s.values.map((v, i) => (v == null ? null : (running[i]! += v))))
    return [times, ...stacked.reverse()] as uPlot.AlignedData
  }, [times, series, bars])
  const drawn = bars ? [...series].reverse() : series

  useEffect(() => {
    const el = box.current
    if (!el) return
    const grid = css('--grid')
    const axisText = css('--faint')
    const axis: uPlot.Axis = {
      stroke: axisText,
      grid: { stroke: grid, width: 1 },
      ticks: { show: false },
      // Whole pixels only: uPlot reads the digits just before "px", and took 10.5 for 5.
      font: '11px "JetBrains Mono Variable", ui-monospace, monospace',
    }
    const opts: uPlot.Options = {
      width: el.clientWidth,
      height,
      padding: [8, 24, 0, 0],
      cursor: { points: { size: 6 }, drag: { x: false, y: false } },
      legend: { show: false },
      // Axis times in the person's zone and clock. uPlot's templates are 12-hour ({h}, {aa}) by default.
      tzDate: (ts) => {
        const zone = displayZone()
        return zone ? uPlot.tzDate(new Date(ts * 1000), zone) : new Date(ts * 1000)
      },
      fmtDate: (tpl) => {
        const day = tpl.replace(/\{M\}\/\{D\}(\/\{YY\})?/, '{D} {MMM}')
        return uPlot.fmtDate(displayHour12() ? day : day.replace('{h}', '{HH}').replace(/\{(aa|AA|a|A)\}/g, ''))
      },
      scales: { x: { time: true }, y: { range: (_u, min, max) => [Math.min(0, min), max > 0 ? max * 1.1 : 1] } },
      axes: [
        { ...axis, space: 70, size: 40 },
        {
          ...axis,
          values: (_u, ticks) => ticks.map((t) => formatRef.current(t)),
          // Wide enough for the longest label ("190.73 MB"), at the mono font's ~6.6px a character.
          size: (_u, values) => Math.max(40, ...(values ?? []).map((v) => Math.ceil(String(v).length * 6.6) + 12)),
        },
      ],
      series: [
        {},
        ...drawn.map((s) => {
          const color = resolveColor(s.color)
          if (bars) return { label: s.label, stroke: color, width: 0, fill: color, paths: uPlot.paths.bars!({ size: [0.72, 28], gap: 1 }), points: { show: false } } satisfies uPlot.Series
          return {
            label: s.label,
            stroke: color,
            width: 1.5,
            dash: s.dashed ? [4, 4] : undefined,
            fill: area && series.length === 1 ? `${color}22` : undefined,
            // Lines join neighbouring values only; a value with gaps on both sides is drawn as a dot.
            points: { show: true, size: 4, filter: isolated },
            spanGaps: false,
          } satisfies uPlot.Series
        }),
      ],
      hooks: {
        setCursor: [(u) => setCursor(u.cursor.idx ?? null)],
        // Markers: a dashed line down the plot with a small flag at the top, red when it went badly.
        draw: [
          (u) => {
            const { ctx, bbox } = u
            const dpr = devicePixelRatio
            for (const m of markersRef.current) {
              const x = Math.round(u.valToPos(m.at, 'x', true))
              if (x < bbox.left || x > bbox.left + bbox.width) continue
              const color = m.bad ? css('--error') : css('--muted-foreground')
              ctx.save()
              ctx.strokeStyle = color
              ctx.fillStyle = color
              ctx.lineWidth = dpr
              ctx.setLineDash([3 * dpr, 3 * dpr])
              ctx.beginPath()
              ctx.moveTo(x, bbox.top)
              ctx.lineTo(x, bbox.top + bbox.height)
              ctx.stroke()
              ctx.beginPath()
              ctx.moveTo(x - 4 * dpr, bbox.top)
              ctx.lineTo(x + 4 * dpr, bbox.top)
              ctx.lineTo(x, bbox.top + 5 * dpr)
              ctx.fill()
              ctx.restore()
            }
          },
        ],
      },
    }
    plot.current = new uPlot(opts, data, el)
    const observer = new ResizeObserver(() => plot.current?.setSize({ width: el.clientWidth, height }))
    observer.observe(el)
    return () => {
      observer.disconnect()
      plot.current?.destroy()
      plot.current = null
    }
    // Rebuilt when the shape or theme changes; data alone goes through setData below.
  }, [series.length, height, resolved, area, bars, series.map((s) => s.label + s.color).join(), display])

  useEffect(() => {
    plot.current?.setData(data)
  }, [data])

  const markerKey = markers.map((m) => `${m.at}${m.label}${m.bad}`).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: redraws when the markers change; they are read through the ref.
  useEffect(() => {
    plot.current?.redraw(false)
  }, [markerKey])

  // Away from the cursor, each series shows its latest value: the newest bucket is often still empty.
  const latest = (v: (number | null)[]) => v.findLast((x) => x != null) ?? null
  const at = cursor ?? times.length - 1
  // Near the cursor: markers within about a bucket of it, so a thin line is easy to land on.
  const step = times.length > 1 ? times[1]! - times[0]! : 60
  const near = Math.max(step, ((times.at(-1) ?? 0) - (times[0] ?? 0)) / 100)
  const here = cursor == null ? [] : markers.filter((m) => Math.abs(m.at - times[cursor]!) <= near)
  return (
    <div className="min-w-0">
      <div className="flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1 px-1 pb-1.5 text-[11.5px]">
        <span className="num text-faint">{cursor == null ? 'Latest' : times[at] ? formatTime(times[at]! * 1000, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}</span>
        {series.map((s) => (
          <span key={s.label} className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: s.color, opacity: s.dashed ? 0.6 : 1 }} />
            {s.label}
            <span className="num text-foreground">{(() => {
              const v = cursor == null ? latest(s.values) : s.values[cursor]
              return v == null ? '–' : format(v)
            })()}</span>
          </span>
        ))}
        {here.map((m) => (
          <span key={m.at + m.label} className={m.bad ? 'text-error' : 'text-muted-foreground'}>
            ▾ {m.label}
          </span>
        ))}
      </div>
      <div ref={box} className="w-full" style={{ height }} onPointerLeave={() => setCursor(null)} />
    </div>
  )
}
