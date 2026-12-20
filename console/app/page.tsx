'use client'

import { Activity, ArrowRight, Beaker, Zap } from 'lucide-react'
import Link from 'next/link'
import { Suspense } from 'react'
import { useEventNames } from '@/components/event-picker'
import { Bar, EmptyState, ErrorNotice, KpiCard, PageHeader, Panel, Segmented } from '@/components/kit'
import { TimeChart } from '@/components/time-chart'
import { Skeleton } from '@/components/ui/skeleton'
import { useQueryState } from '@/hooks/use-query-state'
import { useSeries } from '@/hooks/use-series'
import { type Experiment, type RecentEvent, type Stats, useApi } from '@/lib/api'
import { ago, change, compact, fmt } from '@/lib/format'
import { isRange, RANGES, type RangeId, windows } from '@/lib/range'

export default function OverviewPage() {
  return (
    <Suspense>
      <Overview />
    </Suspense>
  )
}

const RANGE_OPTIONS = (['24h', '7d', '30d'] as const).map((r) => ({ value: r, label: RANGES[r].label }))
const PERIOD = { '1h': 'hour', '24h': '24 hours', '7d': '7 days', '30d': '30 days' } as const

function Overview() {
  const { params, set } = useQueryState()
  const r = params.get('range')
  const range: RangeId = isRange(r) && r !== '1h' ? r : '24h'
  const events = useSeries({ range })
  const people = useSeries({ range, measure: 'unique' })
  const names = useEventNames()
  const perPerson = events.value && people.value ? events.value / people.value : null
  const perPersonBefore = events.previousValue && people.previousValue ? events.previousValue / people.previousValue : null

  return (
    <>
      <PageHeader title="Overview" description={`Everything your apps sent in the last ${PERIOD[range]}, compared with the ${PERIOD[range]} before.`}>
        <Segmented label="Time range" value={range} onChange={(v) => set({ range: v })} options={RANGE_OPTIONS} />
      </PageHeader>
      <ErrorNotice error={events.error ?? people.error} />
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard label="Events" value={events.value} format={compact} delta={change(events.value ?? 0, events.previousValue ?? 0)} spark={events.spark} loading={events.loading} />
          <KpiCard label="People" value={people.value} format={compact} delta={change(people.value ?? 0, people.previousValue ?? 0)} spark={people.spark} loading={people.loading} delay={40} />
          <KpiCard label="Events per person" value={perPerson} format={(n) => n.toFixed(1)} delta={perPerson && perPersonBefore ? change(perPerson, perPersonBefore) : null} loading={events.loading || people.loading} delay={80} />
          <KpiCard
            label="Event types"
            value={names.data?.events.length}
            format={fmt}
            loading={!names.data}
            hint={<span className="text-[11.5px] text-muted-foreground">seen in the last 30 days</span>}
            delay={120}
          />
        </div>

        <Panel
          title="Activity"
          description={`Events per ${events.interval}. The dashed line is the period before.`}
          action={
            <Link href={`/events/?range=${range}`} className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline">
              Explore <ArrowRight className="size-3" />
            </Link>
          }
          delay={160}
        >
          <div className="px-2 pb-3">
            {events.loading ? (
              <Skeleton className="mx-3 mb-2 h-70" />
            ) : (
              <TimeChart data={events.data} series={[{ key: 's0', label: 'Events', color: 'var(--chart-1)' }]} previousKey="previous" interval={events.interval} />
            )}
          </div>
        </Panel>

        <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          <TopEvents range={range} />
          <LiveFeed />
        </div>
        <ExperimentsSummary />
      </div>
    </>
  )
}

function TopEvents({ range }: { range: RangeId }) {
  const { current } = windows(range)
  const { data, error } = useApi<Stats>('/v1/events/stats', {
    group_by: '$event',
    limit: 8,
    from: new Date(current.from).toISOString(),
    to: new Date(current.to).toISOString(),
  })
  const rows = data?.rows ?? []
  const max = Math.max(1, ...rows.map((r) => r.value ?? 0))
  return (
    <Panel title="Top events" description="By volume in this period" delay={200}>
      <ErrorNotice error={error} />
      <ul className="flex flex-col gap-0.5 px-3 pb-4">
        {!data && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="mx-2 my-1.5 h-8" />)}
        {data && rows.length === 0 && <EmptyState icon={<Zap className="size-5" />} title="No events in this period" />}
        {rows.map((r) => (
          <li key={r.group}>
            <Link
              href={`/events/?event=${encodeURIComponent(r.group ?? '')}&range=${range}`}
              className="group flex flex-col gap-1.5 rounded-lg px-2 py-2 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex items-center justify-between gap-3 text-[13px]">
                <span className="truncate font-mono">{r.group}</span>
                <span className="tabular font-medium">{fmt(r.value)}</span>
              </span>
              <Bar value={(r.value ?? 0) / max} />
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

function LiveFeed() {
  const { data } = useApi<{ events: RecentEvent[] }>('/v1/events/recent', { limit: 8 }, { refreshInterval: 3000 })
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <span className="relative flex size-2">
            <span className="ping-dot absolute inline-flex size-full rounded-full bg-good" />
            <span className="relative inline-flex size-2 rounded-full bg-good" />
          </span>
          Live
        </span>
      }
      description="Newest arrivals"
      action={
        <Link href="/live/" className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline">
          All <ArrowRight className="size-3" />
        </Link>
      }
      delay={240}
    >
      <ul className="flex flex-col px-3 pb-3">
        {!data && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="mx-2 my-1.5 h-9" />)}
        {data?.events.length === 0 && <EmptyState icon={<Activity className="size-5" />} title="Nothing in the last 24 hours" />}
        {data?.events.map((e) => (
          <li key={e.event_id} className="rise flex items-center gap-3 rounded-lg px-2 py-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-accent-foreground">
              <Zap className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-mono text-[12.5px] font-medium">{e.event_name}</span>
              <span className="block truncate text-[11.5px] text-muted-foreground">{e.user_id || e.anonymous_id || 'no person'}</span>
            </span>
            <span className="shrink-0 text-[11.5px] text-muted-foreground tabular">{ago(e.ingested_at)}</span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

function ExperimentsSummary() {
  const { data } = useApi<{ experiments: Experiment[] }>('/v1/experiments')
  const list = data?.experiments.slice(0, 6) ?? []
  if (data && list.length === 0) return null
  return (
    <Panel
      title="Experiments"
      description="Most recently active"
      action={
        <Link href="/experiments/" className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline">
          All <ArrowRight className="size-3" />
        </Link>
      }
      delay={280}
    >
      <div className="grid gap-2 px-4 pb-4 sm:grid-cols-2 lg:grid-cols-3">
        {!data && Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-16 rounded-xl" />)}
        {list.map((x) => (
          <Link
            key={x.experiment_id}
            href={`/experiments/view/?id=${encodeURIComponent(x.experiment_id)}`}
            className="flex items-center gap-3 rounded-xl border bg-background/40 p-3 outline-none transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-accent-foreground">
              <Beaker className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate font-mono text-[12.5px] font-medium">{x.experiment_id}</span>
              <span className="block text-[11.5px] text-muted-foreground">
                {compact(Number(x.visitors))} people · active {ago(x.last_seen)}
              </span>
            </span>
          </Link>
        ))}
      </div>
    </Panel>
  )
}
