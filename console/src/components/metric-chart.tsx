import { LineChart } from 'lucide-react'
import { type ChartSeries, TimeSeries } from '@/components/chart'
import { Empty, ErrorBox, Loading, seriesColor } from '@/components/kit'
import { ApiError, type MetricResult, useApi } from '@/lib/api'
import { metricFormat } from '@/lib/format'
import { iso } from '@/lib/time'

export type MetricQuery = { metric: string; agg?: string; group_by?: string[]; where?: string[]; service?: string[] }

/** One metric query over the page's time range, laid out on a full time axis: a missing point is a gap. */
export function useMetric(q: MetricQuery | null, range: { from: number; to: number }) {
  const result = useApi<MetricResult>(
    q ? `/v1/metrics/${encodeURIComponent(q.metric)}/query` : null,
    { from: iso(range.from), to: iso(range.to), agg: q?.agg, group_by: q?.group_by, where: q?.where, service: q?.service },
    { refetchInterval: 30_000 },
  )
  const step = result.data?.interval_seconds ?? 60
  const times: number[] = []
  for (let t = Math.floor(range.from / 1000 / step) * step; t < range.to / 1000; t += step) times.push(t)
  const series: (ChartSeries & { labels: Record<string, string> })[] = (result.data?.series ?? []).map((s, i) => {
    const byTime = new Map(s.points)
    return {
      labels: s.labels,
      label: Object.values(s.labels).join(' · ') || (q?.metric ?? ''),
      color: seriesColor(i),
      values: times.map((t) => byTime.get(t) ?? null),
    }
  })
  const format = metricFormat(result.data?.unit ?? '', result.data?.agg ?? q?.agg ?? '')
  const missing = result.error instanceof ApiError && result.error.status === 404
  return { result, times, series, format, missing }
}

/** A chart for one metric query, with its own empty and error states. */
export function MetricChart({ query, range, height = 180, empty }: { query: MetricQuery; range: { from: number; to: number }; height?: number; empty?: string }) {
  const m = useMetric(query, range)
  if (m.result.isLoading) return <Loading rows={4} />
  if (m.missing || (m.result.data && m.series.length === 0))
    return <Empty icon={<LineChart className="size-5" />} title={`No ${query.metric} data`}>{empty ?? 'Nothing reported in this time range.'}</Empty>
  if (m.result.error) return <ErrorBox error={m.result.error} />
  return <TimeSeries times={m.times} series={m.series} height={height} format={(v) => m.format(v)} />
}
