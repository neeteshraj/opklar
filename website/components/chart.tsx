import type { Break, Point } from './breaks'

const at = (now: string, min: number) => {
  const [h, m] = now.split(':').map(Number) as [number, number]
  const t = (((h * 60 + m + min) % 1440) + 1440) % 1440
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}
const label = (v: number, unit: string) => {
  if (unit === '%') return `${v}%`
  if (unit === 'ms') return v >= 1000 ? `${v / 1000} s` : `${v} ms`
  return unit ? `${v} ${unit}` : v.toLocaleString('en-US')
}

/** One series over time: ink while all was well, red (amber for what only wants watching) while it was not, green once it was again. */
export function Chart({ c }: { c: Break['chart'] }) {
  const first = c.points[0]![0]
  const step = c.points[1]![0] - first
  const span = -first + (c.bars ? step : 0)
  const x = (t: number) => ((t - first) / span) * 1000
  const y = (v: number) => 100 - (v / c.max) * 100
  const tone = (t: number) => (t < c.from ? '' : c.to === undefined || t < c.to ? 'bad' : 'ok')

  const parts: { tone: string; points: Point[] }[] = []
  for (const p of c.points) {
    const last = parts.at(-1)
    const k = tone(p[0])
    if (last?.tone === k) last.points.push(p)
    else if (!last || c.bars) parts.push({ tone: k, points: [p] })
    else {
      // A line steps at the very minute of the change, where its flag stands.
      const when = k === 'ok' ? c.to! : c.from
      const old = last.points.at(-1)![1]
      last.points.push([when, old])
      parts.push({ tone: k, points: [[when, old], [when, p[1]], p] })
    }
  }
  const line = (points: Point[]) => points.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)} ${y(v ?? 0).toFixed(2)}`).join('')
  const bar = ([t, v]: Point) => {
    const w = (1000 / span) * step
    return v ? `M${(x(t) + w * 0.14).toFixed(1)} 100V${Math.min(98.6, y(v)).toFixed(2)}h${(w * 0.72).toFixed(1)}V100Z` : ''
  }

  const [h, m] = c.now.split(':').map(Number) as [number, number]
  const clock = h * 60 + m
  const ticks: number[] = []
  for (let t = Math.ceil((first + clock) / c.step) * c.step - clock; t <= 0; t += c.step) ticks.push(t)
  const [grid, name] = c.limit ?? [c.max / 2]

  return (
    <figure className="chart">
      <figcaption>
        <span>{c.name}</span>
        <b>{c.value}</b>
        <small>was {c.was}</small>
      </figcaption>
      <div className="plot" aria-hidden="true">
        <span className={name ? 'grid limit' : 'grid'} style={{ bottom: `${(grid / c.max) * 100}%` }}>
          <em>{name ?? label(grid, c.unit)}</em>
        </span>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
          {parts.map((p, i) =>
            c.bars ? (
              <path key={i} className={`col ${p.tone}`} d={p.points.map(bar).join('')} />
            ) : p.points.at(-1)![1] === null ? (
              // Nothing answered: no line, only how long it lasted.
              <g key={i} className={p.tone}><path className="fill" d={`M${x(p.points[0]![0]).toFixed(1)} 0H${x(c.to ?? 0).toFixed(1)}V100H${x(p.points[0]![0]).toFixed(1)}Z`} /></g>
            ) : (
              <g key={i} className={p.tone}>
                <path className="fill" d={`${line(p.points)}L${x(p.points.at(-1)![0]).toFixed(1)} 100L${x(p.points[0]![0]).toFixed(1)} 100Z`} />
                <path className="line" d={line(p.points)} />
              </g>
            ),
          )}
        </svg>
        {c.marks.map(([t, text], i) => (
          <span key={text} className={`mark${i ? ' ok' : ''}${x(t) > 760 ? ' left' : ''}`} style={{ left: `${x(t) / 10}%` }}>
            <em>{text}</em>
          </span>
        ))}
        {ticks.filter((t) => x(t) > 25 && x(t) < 970).map((t) => (
          <time key={t} style={{ left: `${x(t) / 10}%` }}>{at(c.now, t)}</time>
        ))}
      </div>
    </figure>
  )
}
