'use client'

import { AlertTriangle, ArrowLeft, CheckCircle2 } from 'lucide-react'
import Link from 'next/link'
import { Suspense, useState } from 'react'
import { EventPicker } from '@/components/event-picker'
import { Bar, ErrorNotice, KpiCard, PageHeader, Panel } from '@/components/kit'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useQueryState } from '@/hooks/use-query-state'
import { type Results, useApi } from '@/lib/api'
import { compact, fmt, percent, signedPercent } from '@/lib/format'
import { useEventNames } from '@/components/event-picker'
import { RESERVED } from '@/lib/api'
import { cn } from '@/lib/utils'

export default function ExperimentPage() {
  return (
    <Suspense>
      <ExperimentView />
    </Suspense>
  )
}

function ExperimentView() {
  const { params, set } = useQueryState()
  const id = params.get('id') ?? ''
  const names = useEventNames()
  const metric = params.get('metric') ?? names.data?.events.find((e) => !RESERVED.has(e.event_name))?.event_name ?? null
  const control = params.get('control') ?? undefined
  const split = params.get('split') ?? undefined
  const { data, error } = useApi<Results>(id && metric ? `/v1/experiments/${encodeURIComponent(id)}/results` : null, { metric: metric ?? undefined, control, split })
  const [draftSplit, setDraftSplit] = useState(split ?? '')

  const winner = data?.variants
    .filter((v) => v.vs_control?.significant && v.vs_control.absolute_difference > 0)
    .sort((a, b) => b.conversion_rate - a.conversion_rate)[0]
  const total = data?.variants.reduce((s, v) => s + v.visitors, 0) ?? null
  const baseline = data?.variants.find((v) => v.variant === data.control)
  const scale = Math.max(1e-9, ...(data?.variants.flatMap((v) => v.vs_control?.confidence_interval_95.map(Math.abs) ?? []) ?? []))
  const pos = (d: number) => `${50 + (d / scale) * 46}%`

  return (
    <>
      <Link href="/experiments/" className="rise mb-3 inline-flex items-center gap-1 text-[12.5px] font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Experiments
      </Link>
      <PageHeader title={<span className="font-mono">{id}</span>} description="People count once, in the first variant they saw. Their later events count towards it, across sessions and logins." />

      <Panel className="mb-4 overflow-visible" delay={40}>
        <div className="flex flex-wrap items-end gap-3 p-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-muted-foreground">Converts when they do</span>
            <EventPicker label="Conversion event" value={metric} onChange={(v) => set({ metric: v })} className="w-64" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-muted-foreground">Compared with</span>
            <Select value={data?.control ?? ''} onValueChange={(v) => set({ control: v })}>
              <SelectTrigger className="h-9 w-44 rounded-[10px] bg-card" aria-label="Control variant">
                <SelectValue placeholder="Control" />
              </SelectTrigger>
              <SelectContent>
                {data?.variants.map((v) => (
                  <SelectItem key={v.variant} value={v.variant}>
                    {v.variant}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              set({ split: draftSplit.trim() || null })
            }}
          >
            <label className="flex flex-col gap-1.5">
              <span className="text-[11.5px] font-medium text-muted-foreground">Planned split</span>
              <Input value={draftSplit} onChange={(e) => setDraftSplit(e.target.value)} placeholder="equal, or control:50,variant_b:50" className="h-9 w-64 rounded-[10px] bg-card font-mono text-[12.5px]" />
            </label>
            <Button type="submit" variant="outline" className="h-9 rounded-[10px]">
              Check
            </Button>
          </form>
        </div>
      </Panel>

      <ErrorNotice error={error} />
      {data && (
        <div
          role={data.sample_ratio.mismatch ? 'alert' : 'status'}
          className={cn(
            'rise mb-4 flex items-start gap-3 rounded-xl border px-4 py-3 text-[13px]',
            data.sample_ratio.mismatch ? 'border-warn/30 bg-warn/10 text-warn' : 'border-good/25 bg-good/8 text-good',
          )}
        >
          {data.sample_ratio.mismatch ? <AlertTriangle className="mt-0.5 size-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0" />}
          {data.sample_ratio.mismatch ? (
            <span>
              <b>Sample ratio mismatch.</b> Traffic does not match the planned split (p = {data.sample_ratio.p_value.toExponential(1)}). Something is assigning or
              recording people unevenly, so these results may be biased.
            </span>
          ) : (
            <span>Traffic matches the planned split (p = {data.sample_ratio.p_value.toFixed(2)}).</span>
          )}
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="People" value={total} format={compact} loading={!data} delay={80} />
        <KpiCard label="Variants" value={data?.variants.length} format={(n) => String(n)} loading={!data} delay={120} />
        <KpiCard label={`Baseline rate (${data?.control ?? '…'})`} value={baseline?.conversion_rate} format={percent} loading={!data} delay={160} />
        <KpiCard
          label="Leading variant"
          value={winner?.vs_control?.relative_lift ?? (data ? 0 : null)}
          format={(n) => (winner ? signedPercent(n) : 'None yet')}
          loading={!data}
          hint={<span className="truncate text-[11.5px] text-muted-foreground">{winner ? <span className="font-mono">{winner.variant}</span> : 'no significant winner'}</span>}
          delay={200}
        />
      </div>

      <Panel title="Results" description='"Better" and "Worse" mean p < 0.05 against the baseline' delay={240}>
        <div className="overflow-x-auto px-2 pb-3">
          {!data ? (
            <Skeleton className="mx-3 mb-2 h-40" />
          ) : (
            <table className="w-full min-w-[760px] text-left text-[13px]">
              <thead>
                <tr className="text-[11.5px] text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Variant</th>
                  <th className="px-3 py-2 text-right font-medium">People</th>
                  <th className="px-3 py-2 text-right font-medium">Converted</th>
                  <th className="px-3 py-2 font-medium">Rate</th>
                  <th className="px-3 py-2 text-right font-medium">Lift</th>
                  <th className="px-3 py-2 font-medium">Difference, 95% interval</th>
                  <th className="px-3 py-2 text-right font-medium">p-value</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {data.variants.map((v) => {
                  const c = v.vs_control
                  const dir = !c?.significant ? null : c.absolute_difference > 0 ? 'up' : 'down'
                  return (
                    <tr key={v.variant} className="border-t">
                      <td className="px-3 py-3">
                        <span className="font-mono font-medium">{v.variant}</span>
                        {v.variant === data.control && (
                          <Badge variant="secondary" className="ml-2">
                            baseline
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right tabular">{fmt(v.visitors)}</td>
                      <td className="px-3 py-3 text-right tabular">{fmt(v.conversions)}</td>
                      <td className="px-3 py-3">
                        <span className="flex items-center gap-3">
                          <span className="w-12 text-right font-semibold tabular">{percent(v.conversion_rate)}</span>
                          <Bar value={v.conversion_rate / Math.max(...data.variants.map((x) => x.conversion_rate), 1e-9)} className="w-24" />
                        </span>
                      </td>
                      <td className={cn('px-3 py-3 text-right font-medium tabular', dir === 'up' && 'text-good', dir === 'down' && 'text-bad')}>
                        {c ? (c.relative_lift === null ? '—' : signedPercent(c.relative_lift)) : ''}
                      </td>
                      <td className="px-3 py-3">
                        {c && (
                          <div className="flex items-center gap-3" title="Absolute difference in conversion rate">
                            <div className="relative h-5 w-40">
                              <span className="absolute inset-y-0 left-1/2 w-px bg-border" />
                              <span
                                className={cn('absolute top-2 h-1 rounded-full', dir === 'up' ? 'bg-good' : dir === 'down' ? 'bg-bad' : 'bg-muted-foreground/50')}
                                style={{ left: pos(c.confidence_interval_95[0]), right: `calc(100% - ${pos(c.confidence_interval_95[1])})` }}
                              />
                              <span
                                className={cn('absolute top-[5px] -ml-[5px] size-2.5 rounded-full ring-2 ring-card', dir === 'up' ? 'bg-good' : dir === 'down' ? 'bg-bad' : 'bg-muted-foreground')}
                                style={{ left: pos(c.absolute_difference) }}
                              />
                            </div>
                            <span className="text-[11.5px] whitespace-nowrap text-muted-foreground tabular">
                              {signedPercent(c.confidence_interval_95[0])} to {signedPercent(c.confidence_interval_95[1])}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right tabular">{c ? c.p_value.toFixed(3) : ''}</td>
                      <td className="px-3 py-3">
                        {c &&
                          (dir ? (
                            <Badge className={dir === 'up' ? 'bg-good/15 text-good hover:bg-good/15' : 'bg-bad/15 text-bad hover:bg-bad/15'}>{dir === 'up' ? 'Better' : 'Worse'}</Badge>
                          ) : (
                            <Badge variant="outline" className="text-muted-foreground">
                              No clear difference
                            </Badge>
                          ))}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </Panel>
    </>
  )
}
