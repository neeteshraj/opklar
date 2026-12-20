'use client'

import { Repeat2 } from 'lucide-react'
import { Suspense } from 'react'
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'
import { EventPicker, useEventNames } from '@/components/event-picker'
import { EmptyState, ErrorNotice, KpiCard, PageHeader, Panel, Segmented } from '@/components/kit'
import { averages, RetentionGrid } from '@/components/retention-grid'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useQueryState } from '@/hooks/use-query-state'
import { RESERVED, type Retention, useApi } from '@/lib/api'
import { compact, percent } from '@/lib/format'

export default function RetentionPage() {
  return (
    <Suspense>
      <RetentionView />
    </Suspense>
  )
}

const UNITS = { day: 'Daily', week: 'Weekly', month: 'Monthly' } as const
type Unit = keyof typeof UNITS
const PERIODS = { day: [7, 14, 30], week: [4, 8, 12], month: [3, 6, 12] } as const

function RetentionView() {
  const { params, set } = useQueryState()
  const names = useEventNames()
  const fallback = names.data?.events.find((e) => !RESERVED.has(e.event_name))?.event_name ?? null
  const start = params.get('start') ?? fallback
  const back = params.get('back')
  const u = params.get('unit')
  const unit: Unit = u && u in UNITS ? (u as Unit) : 'week'
  const p = Number(params.get('periods'))
  const periods = (PERIODS[unit] as readonly number[]).includes(p) ? p : PERIODS[unit][1]
  const { data, error } = useApi<Retention>(start ? '/v1/retention' : null, { start_event: start ?? undefined, return_event: back ?? undefined, unit, periods })

  const avg = data ? averages(data) : []
  const people = data?.cohorts.reduce((s, c) => s + c.people, 0) ?? null
  const first = avg[0] ?? null
  const lastKnown = [...avg].reverse().find((a) => a !== null) ?? null
  const unitWord = unit === 'day' ? 'day' : unit
  const curve = avg.map((a, k) => ({ period: `${unitWord[0]!.toUpperCase()}${k + 1}`, retained: a === null ? null : a * 100 }))

  return (
    <>
      <PageHeader title="Retention" description="Of the people who started in each period, how many came back in the periods after.">
        <Segmented label="Period" value={unit} onChange={(v) => set({ unit: v, periods: null })} options={(Object.keys(UNITS) as Unit[]).map((x) => ({ value: x, label: UNITS[x] }))} />
      </PageHeader>

      <Panel className="mb-4 overflow-visible" delay={40}>
        <div className="flex flex-wrap items-end gap-3 p-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-muted-foreground">Started when they first did</span>
            <EventPicker label="Start event" value={start} onChange={(v) => set({ start: v })} className="w-64" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-muted-foreground">Came back when they did</span>
            <EventPicker label="Return event" value={back} onChange={(v) => set({ back: v })} allowAny="Any event" className="w-64" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-muted-foreground">Show</span>
            <Select value={String(periods)} onValueChange={(v) => set({ periods: v })}>
              <SelectTrigger className="h-9 w-36 rounded-[10px] bg-card" aria-label="Number of periods">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PERIODS[unit].map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n} {unitWord}s
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        </div>
      </Panel>

      <ErrorNotice error={error} />
      {!start ? (
        <Panel>
          <EmptyState icon={<Repeat2 className="size-5" />} title="Choose the event that starts a cohort">
            Usually a sign-up or first purchase.
          </EmptyState>
        </Panel>
      ) : (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="People in cohorts" value={people} format={compact} loading={!data} delay={80} />
            <KpiCard label={`Back in ${unitWord} 1`} value={first} format={percent} loading={!data} delay={120} />
            <KpiCard label={`Still coming back, ${unitWord} ${avg.findLastIndex((a) => a !== null) + 1 || '…'}`} value={lastKnown} format={percent} loading={!data} delay={160} />
            <KpiCard label="Cohorts" value={data?.cohorts.length} format={(n) => String(n)} loading={!data} delay={200} />
          </div>

          <Panel title="Retention curve" description={`Average share of each cohort that came back, ${unitWord} by ${unitWord}`} delay={240}>
            <div className="px-2 pb-3">
              {!data ? (
                <Skeleton className="mx-3 mb-2 h-56" />
              ) : (
                <ChartContainer config={{ retained: { label: 'Came back', color: 'var(--chart-1)' } }} className="aspect-auto h-56 w-full">
                  <LineChart data={curve} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--grid)" />
                    <XAxis dataKey="period" tickLine={false} axisLine={false} tickMargin={10} className="text-[11px]" />
                    <YAxis tickLine={false} axisLine={false} width={40} domain={[0, 'auto']} tickFormatter={(v: number) => `${v}%`} className="text-[11px]" />
                    <ChartTooltip content={<ChartTooltipContent formatter={(v) => <span className="tabular font-medium">{(v as number).toFixed(1)}% came back</span>} />} />
                    <Line dataKey="retained" type="monotone" stroke="var(--chart-1)" strokeWidth={2.25} dot={{ r: 3, fill: 'var(--card)', strokeWidth: 2 }} connectNulls={false} />
                  </LineChart>
                </ChartContainer>
              )}
            </div>
          </Panel>

          <Panel title="Cohorts" description="Each row is the people who first started in that period" delay={280}>
            <div className="px-4 pb-5">
              {!data ? (
                <Skeleton className="h-64" />
              ) : data.cohorts.length === 0 ? (
                <EmptyState icon={<Repeat2 className="size-5" />} title="Nobody started in this period" />
              ) : (
                <RetentionGrid data={data} />
              )}
            </div>
          </Panel>
        </div>
      )}
    </>
  )
}
