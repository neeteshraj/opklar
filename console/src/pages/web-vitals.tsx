import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { TimeSeries } from '@/components/chart'
import { FilterBar, FilterMenu } from '@/components/filters'
import { BellRing, Gauge } from '@/components/icons'
import { ChartSkeleton, type Column, DataTable, Delta, Empty, ErrorBox, Lamp, Panel, Segmented, Stat, StatStrip, State, type Tone } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { useApi } from '@/lib/api'
import { compact } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso, stepsOf } from '@/lib/time'
import { cn } from '@/lib/utils'

type Name = 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB'
type Rating = 'poor' | 'needs-improvement' | 'good'
type Metric = { metric: Name; p75: number | null; rating: Rating | null; n: number; good: number | null; poor: number | null; previous: number | null; thresholds: [good: number, poor: number] }
type Page = { page: string; views: number; metrics: Partial<Record<Name, { p75: number | null; n: number; rating: Rating | null }>> }
type Vitals = { metrics: Metric[]; pages: Page[]; series: { t: number; metric: Name; p75: number | null }[]; step: number; hosts: string[] }

const ABOUT: Record<Name, { name: string; means: string; what: string }> = {
  LCP: { name: 'Largest Contentful Paint', means: 'the page is there', what: 'When the main content has loaded' },
  INP: { name: 'Interaction to Next Paint', means: 'it answers a press', what: 'How quickly the page answers clicks and keys' },
  CLS: { name: 'Cumulative Layout Shift', means: 'it stays in place', what: 'How much the page jumps around while loading' },
  FCP: { name: 'First Contentful Paint', means: 'something shows', what: 'When anything first appears' },
  TTFB: { name: 'Time to First Byte', means: 'the server answers', what: 'How long the server takes to start answering' },
}
/** The three that Google calls core, and two that help to explain them. */
const CORE: Name[] = ['LCP', 'INP', 'CLS']
const ORDER: Name[] = [...CORE, 'FCP', 'TTFB']
const RATINGS: Rating[] = ['poor', 'needs-improvement', 'good']
const LIGHT: Record<Rating, { tone: Tone; says: string }> = { poor: { tone: 'red', says: 'poor' }, 'needs-improvement': { tone: 'amber', says: 'needs work' }, good: { tone: 'green', says: 'good' } }
const UNRATED = { tone: 'grey', says: 'no visits' } as const
/** The worst rating among several, if any has one. */
const worstOf = (all: { rating: Rating | null }[]) => RATINGS.find((r) => all.some((x) => x.rating === r))

/** A metric's value as people read it: seconds or milliseconds, and CLS as a plain score. */
function show(metric: Name, v: number | null | undefined) {
  if (v === null || v === undefined) return '–'
  if (metric === 'CLS') return v.toFixed(2)
  return v >= 1000 ? `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}\u00a0s` : `${Math.round(v)}\u00a0ms`
}

/** What is not good, the worst rating only: "INP needs work", "LCP and CLS are poor". */
function standOf(all: Metric[]) {
  const worst = worstOf(all)
  if (!worst) return null
  const names = all.filter((m) => m.rating === worst).map((m) => m.metric)
  const [is, needs] = names.length > 1 ? ['are', 'need'] : ['is', 'needs']
  const words = worst === 'good' ? 'All good' : `${names.join(', ').replace(/, (?!.*, )/, ' and ')} ${worst === 'poor' ? `${is} poor` : `${needs} work`}`
  return { tone: LIGHT[worst].tone, words }
}

export function WebVitalsPage() {
  const search = useSearch({ from: '/web-vitals' })
  const navigate = useNavigate({ from: '/web-vitals' })
  const range = useTimeRange('24h', '90d')
  const canAlert = useCan('alerts:write')
  const [picked, setPicked] = useState<Name>()
  const { device, host } = search
  const { data, error } = useApi<Vitals>('/v1/web-vitals', { from: iso(range.from), to: iso(range.to), device: device ?? '', host: host ?? '' })
  const metrics = data ? ORDER.map((m) => data.metrics.find((x) => x.metric === m)!) : []
  const stand = standOf(metrics)
  // Until one is picked, the line of the one that is worst.
  const m = metrics.find((x) => x.metric === picked) ?? metrics.find((x) => x.rating === worstOf(metrics)) ?? metrics[0]

  return (
    <>
      <PageBar title="Web vitals" state={stand && <State tone={stand.tone}>{stand.words}</State>}>
        <TimeRangePicker fallback="24h" max="90d" />
      </PageBar>
      <div className="page @container">
        <FilterBar className="-mb-4">
          <Segmented label="Device" value={device ?? ''} onChange={(d) => navigate({ search: (s) => ({ ...s, device: d || undefined }) })} options={[{ value: '', label: 'All devices' }, { value: 'mobile', label: 'Mobile' }, { value: 'tablet', label: 'Tablet' }, { value: 'desktop', label: 'Desktop' }]} />
          {(!!host || (data?.hosts.length ?? 0) > 1) && (
            <FilterMenu label="Site" single value={host ? [host] : []} onChange={(v) => navigate({ search: (s) => ({ ...s, host: v?.[0] }) })} options={data?.hosts.map((h) => ({ value: h }))} />
          )}
          <span className="text-sm text-pretty text-muted-foreground sm:ml-auto">What three in four visits got, or better: the 75th percentile</span>
        </FilterBar>
        <ErrorBox error={error} />
        {!data ? (
          !error && <><StatStrip loading>{CORE.map((c) => <Stat key={c} label={c} value="" />)}</StatStrip><ChartSkeleton height={220} /></>
        ) : metrics.every((x) => !x.n) ? (
          device || host ? (
            <Empty icon={<Gauge />} title="No visits like that in this period">Choose another device or site, or widen the time range.</Empty>
          ) : (
            <Empty icon={<Gauge />} title="No web vitals in this period">
              Add opklar-vitals.js, or the session replay script, to your web app (Settings, Connect data, Web vitals). Each visit then reports how fast the page loaded, how quickly it answered and how much it moved.
            </Empty>
          )
        ) : (
          <>
            <div role="group" aria-label="Choose what the chart shows" className="-mx-3 grid grid-cols-2 gap-x-2 gap-y-2 @3xl:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,0.8fr)] @3xl:grid-rows-2">
              {metrics.map((x) => <Vital key={x.metric} m={x} chosen={x === m} onChoose={() => setPicked(x.metric)} />)}
            </div>
            {m && (
              <Panel
                title={ABOUT[m.metric].name}
                actions={canAlert && (
                  <Button asChild variant="outline" size="sm">
                    <Link to="/alerts" search={{ create: true, name: `${m.metric} is poor${device ? ` on ${device}` : ''}`, query: { source: 'vitals', metric: m.metric, stat: 'p75', ...(device ? { device } : {}) } }}><BellRing /> <span>Alert me<span className="max-sm:sr-only"> when it gets worse</span></span></Link>
                  </Button>
                )}
              >
                <p className="-mt-3 pb-4 text-muted-foreground">{ABOUT[m.metric].what}</p>
                <Line m={m} data={data} range={range} />
              </Panel>
            )}
            <Panel title="Pages"><Pages pages={data.pages} /></Panel>
          </>
        )}
        <Checks vitals={data} />
      </div>
    </>
  )
}

/** One metric: its light and figure, what it means, and how the visits share out. Pressed, its line shows below. */
function Vital({ m, chosen, onChoose }: { m: Metric; chosen: boolean; onChoose: () => void }) {
  const core = CORE.includes(m.metric)
  const good = Math.round((m.good ?? 0) * 100)
  const poor = Math.round((m.poor ?? 0) * 100)
  const shares = [{ n: good, what: 'good', color: 'bg-green' }, { n: Math.max(0, 100 - good - poor), what: 'middling', color: 'bg-amber' }, { n: poor, what: 'poor', color: 'bg-red' }]
  const words = shares.map((s) => `${s.n}%\u00a0${s.what}`).join(', ')
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onChoose}
      title={`${ABOUT[m.metric].name}, ${compact(m.n)} visits: ${words}`}
      className={cn('grid content-start rounded-xl p-3 text-left transition-colors', chosen ? 'bg-panel' : 'hover:bg-panel', core ? 'col-span-2 @3xl:col-span-1 @3xl:row-span-2' : '@3xl:col-start-4')}
    >
      <span className="flex items-center gap-2.5 font-semibold">
        <Lamp {...(m.rating ? LIGHT[m.rating] : UNRATED)} />
        {m.metric}
        {!core && <span className="num ml-auto text-lg">{show(m.metric, m.p75)}</span>}
      </span>
      {core && (
        <span className="mt-1.5 flex flex-wrap items-baseline gap-x-3">
          <span className="num text-2xl font-semibold tracking-[-0.03em]">{show(m.metric, m.p75)}</span>
          <Delta now={m.p75} before={m.previous || null} better="down" words={m.metric === 'CLS' ? undefined : ['slower', 'faster']} />
        </span>
      )}
      <span className="text-muted-foreground">{ABOUT[m.metric].means}</span>
      {m.good !== null && (
        <>
          <span className={cn('flex gap-0.5 overflow-hidden rounded-full', core ? 'mt-3.5 h-2.5' : 'mt-2 h-1.5')} aria-hidden>
            {shares.map((s) => s.n > 0 && <span key={s.what} className={s.color} style={{ width: `${s.n}%` }} />)}
          </span>
          <span className={core ? 'num mt-2 text-sm text-muted-foreground' : 'sr-only'}>{words}</span>
        </>
      )}
    </button>
  )
}

/** The metric over time, between the line up to which it is good and the one past which it is poor. */
function Line({ m, data, range }: { m: Metric; data: Vitals; range: { from: number; to: number } }) {
  const at = new Map(data.series.filter((s) => s.metric === m.metric).map((s) => [s.t, s.p75]))
  const [good, poor] = m.thresholds
  const times = stepsOf(range, data.step)
  return (
    <TimeSeries
      times={times}
      series={[
        { label: m.metric, color: 'var(--s1)', values: times.map((t) => at.get(t) ?? null) },
        { label: 'Good up to', color: 'var(--green)', values: times.map(() => good), dashed: true },
      ]}
      format={(v) => show(m.metric, v)}
      height={220}
      limit={{ value: poor, label: `poor past ${show(m.metric, poor)}` }}
    />
  )
}

/** Every page of the site: the ones with a poor figure first, then those that need work, then the most visited. */
function Pages({ pages }: { pages: Page[] }) {
  const worst = (p: Page) => worstOf(Object.values(p.metrics)) ?? 'good'
  return (
    <DataTable
      rows={[...pages].sort((a, b) => RATINGS.indexOf(worst(a)) - RATINGS.indexOf(worst(b)) || b.views - a.views)}
      rowKey={(p) => p.page}
      empty={<Empty slim title="No pages in this period" />}
      columns={[
        {
          key: 'page',
          header: 'Page',
          cell: (p) => (
            <span className="flex items-center gap-3">
              <Lamp {...LIGHT[worst(p)]} />
              <span className="block max-w-[24ch] truncate font-semibold sm:max-w-[44ch]" title={p.page}>{p.page}</span>
            </span>
          ),
          sort: (p) => p.page,
        },
        { key: 'views', header: 'Visits', cell: (p) => compact(p.views), sort: (p) => p.views, align: 'right' },
        ...ORDER.map((name): Column<Page> => ({
          key: name,
          header: name,
          cell: (p) => {
            const c = p.metrics[name]
            return <span className={c?.rating === 'poor' ? 'font-semibold text-error' : undefined} title={c && `${compact(c.n)} visits`}>{show(name, c?.p75)}</span>
          },
          sort: (p) => p.metrics[name]?.p75 ?? -1,
          align: 'right',
        })),
      ]}
    />
  )
}

type Check = { id: string; name: string; url: string; ttfb_ms: number | null; lcp_ms: number | null; cls: number | null; runs: number }

/**
 * What browser checks measure, beside what real visits do: the same page, the lab and the field. A check runs
 * from one place on one machine, so it shows the page's own weight; visits add every network and device.
 */
function Checks({ vitals }: { vitals?: Vitals }) {
  const checks = useApi<{ checks: Check[] }>('/v1/uptime/vitals').data?.checks ?? []
  if (!checks.length) return null
  const pathOf = (u: string) => {
    try {
      return new URL(u).pathname
    } catch {
      return u
    }
  }
  const both = (name: Name, key: 'lcp_ms' | 'ttfb_ms' | 'cls'): Column<Check> => ({
    key,
    header: name,
    cell: (c) => {
      const poorPast = vitals?.metrics.find((x) => x.metric === name)?.thresholds[1]
      const visits = vitals?.pages.find((p) => p.page === pathOf(c.url))?.metrics[name]?.p75 ?? null
      const poor = c[key] !== null && poorPast !== undefined && c[key] > poorPast
      return <><span className={poor ? 'font-semibold text-error' : 'text-foreground'}>{show(name, c[key])}</span>{visits !== null && `, visits ${show(name, visits)}`}</>
    },
    sort: (c) => c[key] ?? -1,
    align: 'right',
  })
  return (
    <Panel title="From browser checks, the last week">
      <DataTable
        rows={checks}
        rowKey={(c) => c.id}
        columns={[
          {
            key: 'check',
            header: 'Browser check',
            cell: (c) => (
              <Link to="/uptime/$id" params={{ id: c.id }} className="block max-w-[34ch] py-2 leading-tight">
                <span className="block truncate font-semibold">{c.name}</span>
                <span className="block truncate text-sm font-normal text-muted-foreground">{pathOf(c.url)}</span>
              </Link>
            ),
          },
          { key: 'runs', header: 'Runs', cell: (c) => compact(c.runs), align: 'right' },
          both('LCP', 'lcp_ms'),
          both('TTFB', 'ttfb_ms'),
          both('CLS', 'cls'),
        ]}
      />
      <p className="mt-3 max-w-[92ch] text-sm text-pretty text-muted-foreground">The 75th percentile of each check&apos;s runs, beside real visits to the same page where there are any. A check is one browser in one place: when visits are much slower than the check, the difference is your visitors&apos; networks and devices.</p>
    </Panel>
  )
}
