'use client'

import { ArrowDown, Filter, Plus, X } from 'lucide-react'
import { Suspense } from 'react'
import { EventPicker, useEventNames } from '@/components/event-picker'
import { FunnelChart } from '@/components/funnel-chart'
import { EmptyState, ErrorNotice, KpiCard, PageHeader, Panel, Segmented } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useQueryState } from '@/hooks/use-query-state'
import { type Funnel, RESERVED, useApi } from '@/lib/api'
import { compact, duration, percent } from '@/lib/format'

export default function FunnelsPage() {
  return (
    <Suspense>
      <Funnels />
    </Suspense>
  )
}

const WINDOWS = ['30m', '1h', '1d', '7d', '30d'] as const
const WINDOW_LABEL = { '30m': '30 minutes', '1h': '1 hour', '1d': '1 day', '7d': '7 days', '30d': '30 days' } as const
const SPANS = { '7d': 7, '30d': 30, '90d': 89 } as const
type Span = keyof typeof SPANS

function Funnels() {
  const { params, set } = useQueryState()
  const names = useEventNames()
  const steps = params.getAll('steps')
  const w = params.get('window')
  const window = (WINDOWS as readonly string[]).includes(w ?? '') ? (w as (typeof WINDOWS)[number]) : '1d'
  const sp = params.get('span')
  const span: Span = sp && sp in SPANS ? (sp as Span) : '30d'
  const complete = steps.length >= 2 && steps.every(Boolean)
  const from = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 - SPANS[span] * 86_400_000).toISOString()
  const { data, error, isLoading } = useApi<Funnel>(complete ? '/v1/funnels' : null, { steps, window, from })

  const setStep = (i: number, name: string | null) => {
    const next = [...steps]
    next[i] = name ?? ''
    set({ steps: next })
  }
  // Start from the most common non-reserved events, so the page is never blank.
  const suggest = () => {
    const common = (names.data?.events ?? []).map((e) => e.event_name).filter((n) => !RESERVED.has(n)).slice(0, 3)
    set({ steps: common.length >= 2 ? common : ['', ''] })
  }

  const result = data?.steps ?? []
  const started = result[0]?.people ?? null
  const finished = result.at(-1)?.people ?? null
  const worst = result
    .slice(1)
    .map((s, i) => ({ name: s.event_name, after: result[i]!.event_name, drop: 1 - s.conversion_from_previous }))
    .sort((a, b) => b.drop - a.drop)[0]

  return (
    <>
      <PageHeader title="Funnels" description="How many people complete a sequence of steps, in order, and where they drop off.">
        <Segmented label="Date range" value={span} onChange={(v) => set({ span: v })} options={(Object.keys(SPANS) as Span[]).map((s) => ({ value: s, label: s.toUpperCase() }))} />
      </PageHeader>

      <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <Panel title="Steps" description="Each person must do these in this order" delay={40} className="overflow-visible">
          <div className="flex flex-col gap-1 px-4 pb-4">
            {steps.length === 0 ? (
              <EmptyState icon={<Filter className="size-5" />} title="Build a funnel">
                <Button className="mt-3" onClick={suggest}>
                  Start with your top events
                </Button>
              </EmptyState>
            ) : (
              steps.map((step, i) => (
                <div key={i} className="flex flex-col items-stretch">
                  {i > 0 && <ArrowDown className="mx-auto my-1 size-3.5 text-muted-foreground" aria-hidden />}
                  <div className="flex items-center gap-2">
                    <span className="grid size-6 shrink-0 place-items-center rounded-md bg-accent text-[11px] font-semibold text-accent-foreground tabular">{i + 1}</span>
                    <EventPicker label={`Step ${i + 1}`} value={step || null} onChange={(v) => setStep(i, v)} className="min-w-0 flex-1" />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0"
                      aria-label={`Remove step ${i + 1}`}
                      disabled={steps.length <= 2}
                      onClick={() => set({ steps: steps.filter((_, j) => j !== i) })}
                    >
                      <X />
                    </Button>
                  </div>
                </div>
              ))
            )}
            {steps.length > 0 && steps.length < 10 && (
              <Button variant="outline" className="mt-3 h-9 border-dashed" onClick={() => set({ steps: [...steps, ''] })}>
                <Plus /> Add a step
              </Button>
            )}
            {steps.length > 0 && (
              <div className="mt-4 flex flex-col gap-1.5 border-t pt-4">
                <span className="text-[11.5px] font-medium text-muted-foreground">Finish within</span>
                <Select value={window} onValueChange={(v) => set({ window: v })}>
                  <SelectTrigger className="h-9 rounded-[10px] bg-card" aria-label="Finish within">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WINDOWS.map((w) => (
                      <SelectItem key={w} value={w}>
                        {WINDOW_LABEL[w]} of the first step
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        </Panel>

        <div className="grid min-w-0 gap-4">
          <ErrorNotice error={error} />
          {!complete ? (
            <Panel delay={80}>
              <EmptyState title="Choose at least two steps">Pick events on the left. People who did the first step and then the next, within the window, count as converting.</EmptyState>
            </Panel>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                <KpiCard label="Started" value={started} format={compact} loading={isLoading} hint={<span className="text-[11.5px] text-muted-foreground">did step 1</span>} delay={80} />
                <KpiCard label="Finished" value={finished} format={compact} loading={isLoading} hint={<span className="text-[11.5px] text-muted-foreground">did every step</span>} delay={120} />
                <KpiCard label="Overall conversion" value={started ? (finished ?? 0) / started : started === 0 ? 0 : null} format={percent} loading={isLoading} hint={<span className="text-[11.5px] text-muted-foreground">within {data ? duration(data.window_seconds) : '…'}</span>} delay={160} />
                <KpiCard
                  label="Biggest drop-off"
                  value={worst?.drop ?? null}
                  format={percent}
                  loading={isLoading}
                  hint={worst ? <span className="block truncate text-[11.5px] text-muted-foreground">after <span className="font-mono">{worst.after}</span></span> : undefined}
                  delay={200}
                />
              </div>
              <Panel title="Conversion by step" description="Share of the people who started" delay={240}>
                <div className="px-5 pb-5">
                  {!data ? (
                    <div className="flex flex-col gap-4">
                      {steps.map((_, i) => (
                        <Skeleton key={i} className="h-12" />
                      ))}
                    </div>
                  ) : started === 0 ? (
                    <EmptyState icon={<Filter className="size-5" />} title="Nobody did the first step in this period" />
                  ) : (
                    <FunnelChart steps={result.map((s) => ({ name: s.event_name, people: s.people }))} />
                  )}
                </div>
              </Panel>
            </>
          )}
        </div>
      </div>
    </>
  )
}
