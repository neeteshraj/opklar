// The lines of one query: which of them stands out, and what each comes to. The page of a metric and the panels of a
// dashboard draw and list them alike.
import { type Column, seriesColor } from '@/components/kit'
import type { useMetric } from '@/components/metric-chart'
import { jumped } from '@/components/metric-words'
import { isNum, roughly } from '@/lib/format'

export type Metric = ReturnType<typeof useMetric>

/** More lines than this cannot be told apart by colour: what matters stands out, the rest steps back. */
export const FEW = 5
/** Six keys are a row or two under a chart; the rest is named elsewhere. */
export const SIX_KEYS = '[&>div>div:last-child>span:nth-child(n+7)]:hidden'

export const figuresOf = (values: (number | null)[]) => {
  const v = values.filter(isNum)
  return v.length ? { last: v.at(-1)!, avg: v.reduce((a, b) => a + b, 0) / v.length, min: Math.min(...v), max: Math.max(...v) } : null
}

/** What a chart is drawn from, with what each line comes to: those that went wrong first, then the largest. */
export const linesOf = (m: Metric, wrong: (label: string, last?: number) => boolean = () => false) =>
  m.series
    .map((s) => {
      const f = figuresOf(s.values)
      return { ...s, ...f, wrong: wrong(s.label, f?.last) }
    })
    .sort((a, b) => Number(b.wrong) - Number(a.wrong) || (b.avg ?? 0) - (a.avg ?? 0))
export type Line = ReturnType<typeof linesOf>[number]

/** Ten milliseconds in each unit: less than that nobody waits for. */
const NOTICED: Record<string, number> = { s: 0.01, ms: 10, us: 10_000, ns: 10_000_000 }
/** The line that got slow. Only of durations that were measured: a gauge in seconds may be an uptime, which always rises. */
export function slowed(m: Metric) {
  const { unit = '', agg = '', kind } = m.result.data ?? {}
  const measured = /^p\d/.test(agg) || ((kind === 'histogram' || kind === 'summary') && /^(avg|min|max)$/.test(agg))
  return measured && NOTICED[unit] ? jumped(m.series, NOTICED[unit]) : null
}

/** A level or a status says with its colour what went wrong, and keeps it. */
export const ownColor = (l: Pick<Line, 'wrong' | 'color'>) => (l.wrong ? 'var(--red)' : /red|amber|error/.test(l.color) ? l.color : undefined)
/** The colour of each of these lines: a few are told apart by it. Among many, and beside one that went wrong, the first is ink and the rest steps back. */
export function inkOf(lines: Pick<Line, 'wrong' | 'color'>[]) {
  const plain = lines.filter((l) => !ownColor(l))
  const back = lines.length > FEW || plain.length < lines.length
  return (l: Pick<Line, 'wrong' | 'color'>) => {
    const i = plain.indexOf(l)
    return ownColor(l) ?? (back && i ? 'var(--bar)' : seriesColor(i))
  }
}

/** What each line comes to, as the columns of a table. */
export function figureColumns(m: Metric): Column<Line>[] {
  const total = m.headline === 'total'
  const column = (key: 'last' | 'avg' | 'min' | 'max', header: string): Column<Line> => ({ key, header, align: 'right', cell: (l) => m.format(l[key]), sort: (l) => l[key] ?? Number.NEGATIVE_INFINITY })
  return [
    total ? { key: 'sum', header: 'In all', align: 'right', cell: (l) => m.format(l.sum), sort: (l) => l.sum } : { ...column('last', 'Latest'), cell: (l) => <span className={l.wrong ? 'font-semibold text-error' : undefined}>{m.format(l.last)}</span> },
    // A count is of the time it was counted in: "Average in 10 min".
    column('avg', total ? `Average in ${roughly((m.result.data?.interval_seconds ?? 60) * 1000)}` : 'Average'),
    column('min', 'Lowest'),
    column('max', 'Highest'),
  ]
}
