import { isCount, isScore, type Print, subject } from '@/components/alert-words'
import { TimeSeries } from '@/components/chart'
import { LineChart } from '@/components/icons'
import { ChartSkeleton, Empty, ErrorBox, seriesColor } from '@/components/kit'
import { useDeployMarkers, useMetric } from '@/components/metric-chart'
import type { AlertCondition, PanelQuery } from '@/lib/api'
import { limitOf } from '@/lib/attention'
import { compact, isNum } from '@/lib/format'
import { asJudged } from '@/lib/query'
import { isWhole } from '@/lib/time'

const key = (labels: Record<string, string>) => JSON.stringify(Object.entries(labels).sort())
/** Each value with those of the `n` - 1 buckets before it. */
const running = (values: (number | null)[], n: number) =>
  values.map((_, i) => {
    const window = values.slice(Math.max(0, i + 1 - n), i + 1).filter((v) => v !== null)
    return window.length ? window.reduce((a, b) => a + b, 0) : null
  })

/** More lines cannot be told apart, nor their names read. */
const MOST = 8

/**
 * What a rule watches, with its line across it. `broke` names the series that broke it: only those are drawn, four at
 * the most. Without them it is those that come nearest to breaking it. `services` are those whose deployments stand on it;
 * a rule on deployments that names none shows them all.
 */
export function AlertChart({ query, condition: c, range, height, limit: print, label, broke = [], services, quiet }: { query: PanelQuery; condition: AlertCondition; range: { from: number; to: number }; height: number; limit: Print; label?: string; broke?: Record<string, string>[]; services?: string[]; quiet?: boolean }) {
  const m = useMetric(asJudged(query, c), range)
  const markers = useDeployMarkers(range, services, !!services?.length || c.type === 'deploy')
  if (m.result.isLoading) return <ChartSkeleton height={height} />
  if (m.missing || (m.result.data && !m.series.length))
    // Nothing to count is an answer; of anything else it means that nobody reports.
    return isCount(query) ? <Empty icon={<LineChart />} title={`No ${subject(query)}`}>None were counted in this time range.</Empty> : <Empty icon={<LineChart />} title="No data in this time range">Nothing was reported for {subject(query)}.</Empty>
  if (!m.result.data) return <ErrorBox error={m.result.error} />
  const step = m.result.data.interval_seconds
  // Of what is counted, a bucket without any holds 0; only one that is cut off, or still filling, says nothing.
  const cut = m.times.map((t) => !isWhole(t, step, range))
  const filled = (values: (number | null)[]) => (isCount(query) ? values.map((v, i) => v ?? (cut[i] ? null : 0)) : values)
  // A limit on the total of a window is one on all its buckets together, so that is what each point shows.
  const buckets = c.type === 'threshold' && c.reduce === 'sum' ? Math.round((c.window_minutes * 60) / step) : 1
  const names = broke.filter((b) => Object.keys(b).length).map(key)
  const found = m.series.filter((s) => names.includes(key(s.labels))).slice(0, 4)
  const all = (found.length ? found : m.series).map((s) => ({ ...s, values: buckets > 1 ? running(filled(s.values), buckets) : filled(s.values) }))
  const low = c.type === 'threshold' ? c.op === 'below' : c.type === 'anomaly' && c.direction === 'below'
  const nearest = ({ values }: { values: (number | null)[] }) => values.reduce<number>((n, v) => (v === null ? n : Math.max(n, low ? -v : v)), -Infinity)
  const series = all.length > MOST ? all.toSorted((a, b) => nearest(b) - nearest(a)).slice(0, MOST).map((s, i) => ({ ...s, color: seriesColor(i) })) : all
  // None while its number is not typed yet, nor for a window shorter than a point of the chart.
  const limit = c.type === 'threshold' && isNum(c.threshold) && buckets >= 1 && { ...limitOf(query, c)!, label: `alert ${c.op} ${print(c.threshold)}` }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <TimeSeries
        times={m.times}
        series={series}
        label={label}
        quiet={quiet}
        height={height}
        bars={query.source === 'exceptions' && buckets === 1}
        format={isScore(query) ? compact : (v) => m.format(v)}
        markers={markers}
        limit={limit || undefined}
      />
      {all.length > MOST && <p className="text-sm text-muted-foreground">The {MOST} {low ? 'lowest' : 'highest'} of {all.length} are drawn.</p>}
    </div>
  )
}
