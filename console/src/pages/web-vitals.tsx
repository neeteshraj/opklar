import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { TimeSeries } from '@/components/chart'
import { BellRing, Gauge } from '@/components/icons'
import { type Column, DataTable, Empty, ErrorBox, Loading, Panel, Segmented } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useApi } from '@/lib/api'
import { compact } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type MetricName = 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB'
type Rating = 'good' | 'needs-improvement' | 'poor' | null
type Metric = { metric: MetricName; p75: number | null; rating: Rating; n: number; good: number | null; poor: number | null; previous: number | null; thresholds: [number, number] }
type Cell = { p75: number | null; n: number; poor: number | null; rating: Rating }
type Overview = { metrics: Metric[]; pages: { page: string; views: number; metrics: Partial<Record<MetricName, Cell>> }[]; series: { t: number; metric: MetricName; p75: number | null; n: number }[]; step: number; hosts: string[] }

const ABOUT: Record<MetricName, { name: string; what: string }> = {
  LCP: { name: 'Largest Contentful Paint', what: 'When the main content has loaded' },
  INP: { name: 'Interaction to Next Paint', what: 'How quickly the page answers clicks and keys' },
  CLS: { name: 'Cumulative Layout Shift', what: 'How much the page jumps around while loading' },
  FCP: { name: 'First Contentful Paint', what: 'When anything first appears' },
  TTFB: { name: 'Time to First Byte', what: 'How long the server takes to start answering' },
}
const ORDER: MetricName[] = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB']
const TONE: Record<Exclude<Rating, null>, string> = { good: 'text-ok', 'needs-improvement': 'text-warn', poor: 'text-error' }
const WORD: Record<Exclude<Rating, null>, string> = { good: 'Good', 'needs-improvement': 'Needs improvement', poor: 'Poor' }

/** A metric's value as people read it: seconds or milliseconds, and CLS as a plain score. */
function show(metric: MetricName, v: number | null | undefined) {
  if (v === null || v === undefined) return '–'
  if (metric === 'CLS') return v.toFixed(2)
  return v >= 1000 ? `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)} s` : `${Math.round(v)} ms`
}

function Card({ m, device }: { m: Metric; device: '' | 'mobile' | 'tablet' | 'desktop' }) {
  const ni = m.good !== null && m.poor !== null ? Math.max(0, 1 - m.good - m.poor) : null
  const change = m.p75 !== null && m.previous ? (m.p75 - m.previous) / m.previous : null
  return (
    <div className="grid content-start gap-2.5 rounded-lg border bg-card p-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold">{m.metric}</span>
        {m.rating && <span className={cn('text-[11.5px] font-medium', TONE[m.rating])}>{WORD[m.rating]}</span>}
      </div>
      <div className="flex items-baseline gap-2">
        <span className={cn('num text-[26px] font-medium tracking-tight', m.rating && TONE[m.rating])}>{show(m.metric, m.p75)}</span>
        {change !== null && Math.abs(change) >= 0.01 && (
          <span className={cn('num text-[12px]', change > 0 ? 'text-error' : 'text-ok')} title="Against the period before">
            {change > 0 ? '+' : ''}
            {Math.round(change * 100)}%
          </span>
        )}
      </div>
      {m.good !== null && (
        <div className="grid gap-1">
          <div className="flex h-1.5 overflow-hidden rounded-full bg-secondary" role="img" aria-label={`${Math.round((m.good ?? 0) * 100)}% good, ${Math.round((m.poor ?? 0) * 100)}% poor`}>
            <i className="bg-ok" style={{ width: `${(m.good ?? 0) * 100}%` }} />
            <i className="bg-warn" style={{ width: `${(ni ?? 0) * 100}%` }} />
            <i className="bg-error" style={{ width: `${(m.poor ?? 0) * 100}%` }} />
          </div>
          <span className="num text-[11px] text-faint">
            {Math.round((m.good ?? 0) * 100)}% good · {Math.round((m.poor ?? 0) * 100)}% poor · {compact(m.n)} visits
          </span>
        </div>
      )}
      <span className="text-[11.5px] text-muted-foreground">
        {ABOUT[m.metric].what}. Good up to {show(m.metric, m.thresholds[0])}, poor past {show(m.metric, m.thresholds[1])}.
      </span>
      <Link
        to="/alerts"
        search={{ create: true, name: `${m.metric} is poor${device ? ` on ${device}` : ''}`, query: { source: 'vitals', metric: m.metric, stat: 'p75', ...(device ? { device } : {}) } }}
        className="mt-auto inline-flex w-fit items-center gap-1 text-[11.5px] text-muted-foreground hover:text-foreground"
      >
        <BellRing className="size-3" /> Alert when it gets worse
      </Link>
    </div>
  )
}

export function WebVitalsPage() {
  const search = useSearch({ from: '/web-vitals' })
  const navigate = useNavigate({ from: '/web-vitals' })
  const range = useTimeRange('24h', '90d')
  const [metric, setMetric] = useState<MetricName>('LCP')
  const device: '' | 'mobile' | 'tablet' | 'desktop' = search.device ?? ''
  const host = search.host ?? ''
  const { data, error, isLoading } = useApi<Overview>('/v1/web-vitals', { from: iso(range.from), to: iso(range.to), device, host })
  const metrics = data ? ORDER.map((m) => data.metrics.find((x) => x.metric === m)!) : []
  const empty = !!data && metrics.every((m) => m.n === 0)

  const series = (data?.series ?? []).filter((s) => s.metric === metric)
  const step = data?.step ?? 300
  const start = Math.floor(range.from / 1000 / step) * step
  const times = Array.from({ length: Math.min(2000, Math.ceil((range.to - range.from) / 1000 / step) + 1) }, (_, i) => start + i * step)
  const at = new Map(series.map((s) => [s.t, s.p75]))
  const limits = data?.metrics.find((m) => m.metric === metric)?.thresholds ?? [0, 0]

  const cell = (m: MetricName) => (p: Overview['pages'][number]) => {
    const c = p.metrics[m]
    return c ? <span className={cn('num', c.rating && TONE[c.rating])} title={`${compact(c.n)} visits`}>{show(m, c.p75)}</span> : <span className="text-faint">–</span>
  }
  const columns: Column<Overview['pages'][number]>[] = [
    { key: 'page', header: 'Page', cell: (p) => <span className="num truncate">{p.page}</span>, sort: (p) => p.page },
    { key: 'views', header: 'Visits', cell: (p) => <span className="num text-muted-foreground">{compact(p.views)}</span>, sort: (p) => p.views, align: 'right', width: '90px' },
    ...ORDER.map((m): Column<Overview['pages'][number]> => ({ key: m, header: m, cell: cell(m), sort: (p) => p.metrics[m]?.p75 ?? -1, align: 'right', width: '100px' })),
  ]

  return (
    <>
      <PageBar title="Web vitals">
        <TimeRangePicker fallback="24h" max="90d" />
      </PageBar>
      <div className="grid gap-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented label="Device" value={device} onChange={(d) => navigate({ search: (s) => ({ ...s, device: d || undefined }) })} options={[{ value: '', label: 'All devices' }, { value: 'mobile', label: 'Mobile' }, { value: 'tablet', label: 'Tablet' }, { value: 'desktop', label: 'Desktop' }]} />
          {(data?.hosts.length ?? 0) > 1 && (
            <Select value={host || 'all'} onValueChange={(v) => navigate({ search: (s) => ({ ...s, host: v === 'all' ? undefined : v }) })}>
              <SelectTrigger size="sm" className="h-7 w-56 text-[12px]" aria-label="Site">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-[12.5px]">All sites</SelectItem>
                {data!.hosts.map((h) => (
                  <SelectItem key={h} value={h} className="text-[12.5px]">{h}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <span className="ml-auto text-[12px] text-muted-foreground">The 75th percentile of real visits: what three in four people got, or better.</span>
        </div>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading rows={8} />
        ) : empty ? (
          <Panel bodyClassName="p-0">
            <Empty icon={<Gauge className="size-5" />} title="No web vitals in this period">
              Add oriel-vitals.js, or the session replay script, to your web app (Settings, Connect data, Web vitals). Each visit then reports how fast the page loaded, how quickly it answered and how much it moved.
            </Empty>
          </Panel>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {metrics.map((m) => (
                <Card key={m.metric} m={m} device={device} />
              ))}
            </div>
            <Panel
              title={<span className="flex items-center gap-3">{ABOUT[metric].name}, 75th percentile <Segmented label="Metric" value={metric} onChange={setMetric} options={ORDER.map((m) => ({ value: m, label: m }))} /></span>}
              bodyClassName="p-3"
            >
              <TimeSeries
                times={times}
                series={[
                  { label: metric, color: 'var(--s1)', values: times.map((t) => at.get(t) ?? null) },
                  { label: 'good', color: 'var(--ok)', values: times.map(() => limits[0]), dashed: true },
                  { label: 'poor', color: 'var(--error)', values: times.map(() => limits[1]), dashed: true },
                ]}
                format={(v) => show(metric, v)}
                height={220}
              />
            </Panel>
            <Panel title="By page" bodyClassName="p-0">
              <DataTable rows={data?.pages ?? []} columns={columns} rowKey={(p) => p.page} initialSort={{ key: 'views', desc: true }} empty={<Empty title="No pages in this period" />} />
            </Panel>
          </>
        )}
        <BrowserVitals overview={data} />
      </div>
    </>
  )
}

type Synthetic = { id: string; name: string; url: string; ttfb_ms: number | null; lcp_ms: number | null; cls: number | null; load_ms: number | null; runs: number }

/**
 * What browser checks measure, beside what real visits do: the same page, the lab and the field. A check runs
 * from one place on one machine, so it shows the page's own weight; visits add every network and device.
 */
function BrowserVitals({ overview }: { overview?: Overview }) {
  const checks = useApi<{ checks: Synthetic[] }>('/v1/uptime/vitals').data?.checks ?? []
  if (!checks.length) return null
  const limits = (m: MetricName) => overview?.metrics.find((x) => x.metric === m)?.thresholds
  const rate = (m: MetricName, v: number | null): Rating => {
    const t = limits(m)
    return v === null || !t ? null : v <= t[0] ? 'good' : v <= t[1] ? 'needs-improvement' : 'poor'
  }
  const pathOf = (u: string) => {
    try {
      return new URL(u).pathname
    } catch {
      return u
    }
  }
  const real = (c: Synthetic, m: MetricName) => overview?.pages.find((p) => p.page === pathOf(c.url))?.metrics[m]?.p75 ?? null
  const both = (m: MetricName, key: 'lcp_ms' | 'ttfb_ms' | 'cls') => (c: Synthetic) => {
    const v = c[key]
    const r = real(c, m)
    return (
      <span className="num whitespace-nowrap">
        <span className={cn(rate(m, v) && TONE[rate(m, v)!])}>{show(m, v)}</span>
        {r !== null && <span className="text-faint"> · visits {show(m, r)}</span>}
      </span>
    )
  }
  const columns: Column<Synthetic>[] = [
    {
      key: 'check',
      header: 'Browser check',
      cell: (c) => (
        <Link to="/uptime/$id" params={{ id: c.id }} className="grid hover:underline">
          <span>{c.name}</span>
          <span className="num truncate text-[11.5px] text-faint">{pathOf(c.url)}</span>
        </Link>
      ),
    },
    { key: 'runs', header: 'Runs', cell: (c) => <span className="num text-muted-foreground">{compact(c.runs)}</span>, align: 'right', width: '80px' },
    { key: 'lcp', header: 'LCP', cell: both('LCP', 'lcp_ms'), sort: (c) => c.lcp_ms ?? -1, align: 'right', width: '170px' },
    { key: 'ttfb', header: 'TTFB', cell: both('TTFB', 'ttfb_ms'), sort: (c) => c.ttfb_ms ?? -1, align: 'right', width: '170px' },
    { key: 'cls', header: 'CLS', cell: both('CLS', 'cls'), sort: (c) => c.cls ?? -1, align: 'right', width: '150px' },
  ]
  return (
    <Panel title="From browser checks, the last week" bodyClassName="p-0">
      <DataTable rows={checks} columns={columns} rowKey={(c) => c.id} />
      <p className="px-4 py-2 text-[11.5px] text-faint">The 75th percentile of each check&apos;s runs, beside real visits to the same page where there are any. A check is one browser in one place: when visits are much slower than the check, the difference is your visitors&apos; networks and devices.</p>
    </Panel>
  )
}
