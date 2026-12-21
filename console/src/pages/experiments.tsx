import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { AlertTriangle, ArrowLeft, Beaker, CheckCircle2 } from '@/components/icons'
import { useState } from 'react'
import { EventPicker } from '@/components/event-picker'
import { DataTable, Empty, ErrorBox, Loading, Panel } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { Input } from '@/components/ui/input'
import { type Experiment, type Results, RESERVED, useApi } from '@/lib/api'
import { ago, compact, fmt, percent, signedPercent } from '@/lib/format'
import { useEventNames } from '@/components/event-picker'
import { cn } from '@/lib/utils'

export function ExperimentsPage() {
  const navigate = useNavigate()
  const { data, error, isLoading } = useApi<{ experiments: Experiment[] }>('/v1/experiments')
  return (
    <>
      <PageBar title="Experiments" />
      <div className="p-4">
        <ErrorBox error={error} />
        <Panel bodyClassName="p-1">
          {isLoading ? <Loading /> : (
            <DataTable
              rows={data?.experiments ?? []}
              rowKey={(x) => x.experiment_id}
              onRowClick={(x) => navigate({ to: '/experiments/$id', params: { id: x.experiment_id } })}
              empty={<Empty icon={<Beaker className="size-5" />} title="No experiments">Send a $exposure event with experiment_id and variant when someone sees a variant.</Empty>}
              columns={[
                { key: 'id', header: 'Experiment', cell: (x) => <span className="num">{x.experiment_id}</span>, sort: (x) => x.experiment_id },
                { key: 'people', header: 'People', align: 'right', cell: (x) => compact(Number(x.visitors)), sort: (x) => Number(x.visitors) },
                { key: 'last', header: 'Last active', align: 'right', cell: (x) => ago(x.last_seen), sort: (x) => x.last_seen },
              ]}
            />
          )}
        </Panel>
      </div>
    </>
  )
}

export function ExperimentPage() {
  const { id } = useParams({ from: '/experiments/$id' })
  const search = useSearch({ from: '/experiments/$id' })
  const navigate = useNavigate({ from: '/experiments/$id' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const names = useEventNames()
  const metric = search.metric ?? names.data?.events.find((e) => !RESERVED.has(e.event_name))?.event_name
  const { data, error, isLoading } = useApi<Results>(metric ? `/v1/experiments/${encodeURIComponent(id)}/results` : null, { metric, control: search.control, split: search.split })
  const [split, setSplit] = useState(search.split ?? '')
  const scale = Math.max(1e-9, ...(data?.variants.flatMap((v) => v.vs_control?.confidence_interval_95.map(Math.abs) ?? []) ?? []))
  const pos = (d: number) => `${50 + (d / scale) * 46}%`

  return (
    <>
      <PageBar back={<Link to="/experiments" aria-label="All experiments" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary"><ArrowLeft className="size-4" /></Link>} title={<span className="num">{id}</span>} />
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-end gap-2 rounded-md border bg-card p-2.5">
          <label className="flex flex-col gap-1"><span className="text-[11px] text-faint">Converts on</span><EventPicker label="Conversion event" value={metric} onChange={(v) => set({ metric: v })} className="w-56" /></label>
          <form className="flex items-end gap-1" onSubmit={(e) => { e.preventDefault(); set({ split: split.trim() || undefined }) }}>
            <label className="flex flex-col gap-1"><span className="text-[11px] text-faint">Planned split</span><Input value={split} onChange={(e) => setSplit(e.target.value)} placeholder="equal, or a:50,b:50" className="num h-7 w-52 rounded-md text-[12px]" /></label>
          </form>
        </div>
        <ErrorBox error={error} />
        {data && (
          <div role={data.sample_ratio.mismatch ? 'alert' : 'status'} className={cn('flex items-start gap-2 rounded-md border px-3 py-2 text-[12.5px]', data.sample_ratio.mismatch ? 'border-warn/40 bg-warn/10 text-warn' : 'border-ok/30 bg-ok/8 text-ok')}>
            {data.sample_ratio.mismatch ? <AlertTriangle className="mt-px size-3.5" /> : <CheckCircle2 className="mt-px size-3.5" />}
            {data.sample_ratio.mismatch ? `Sample ratio mismatch: traffic does not match the planned split (p = ${data.sample_ratio.p_value.toExponential(1)}). Results may be biased.` : `Traffic matches the planned split (p = ${data.sample_ratio.p_value.toFixed(2)}).`}
          </div>
        )}
        <Panel title="Variants" bodyClassName="p-1">
          {isLoading || !data ? <Loading rows={3} /> : (
            <DataTable
              rows={data.variants}
              rowKey={(v) => v.variant}
              columns={[
                { key: 'v', header: 'Variant', cell: (v) => <span className="num">{v.variant}{v.variant === data.control && <span className="ml-2 text-faint">baseline</span>}</span> },
                { key: 'p', header: 'People', align: 'right', cell: (v) => fmt(v.visitors) },
                { key: 'c', header: 'Converted', align: 'right', cell: (v) => fmt(v.conversions) },
                { key: 'r', header: 'Rate', align: 'right', cell: (v) => percent(v.conversion_rate) },
                { key: 'l', header: 'Lift', align: 'right', cell: (v) => <span className={cn(v.vs_control?.significant && (v.vs_control.absolute_difference > 0 ? 'text-ok' : 'text-error'))}>{v.vs_control ? signedPercent(v.vs_control.relative_lift) : ''}</span> },
                {
                  key: 'ci',
                  header: 'Difference, 95% interval',
                  cell: (v) => {
                    const c = v.vs_control
                    if (!c) return null
                    const tone = !c.significant ? 'var(--faint)' : c.absolute_difference > 0 ? 'var(--ok)' : 'var(--error)'
                    return (
                      <span className="flex items-center gap-2">
                        <span className="relative h-3 w-36">
                          <span className="absolute inset-y-0 left-1/2 w-px bg-border" />
                          <span className="absolute top-[5px] h-[2px]" style={{ left: pos(c.confidence_interval_95[0]), right: `calc(100% - ${pos(c.confidence_interval_95[1])})`, background: tone }} />
                          <span className="absolute top-[3px] -ml-[3px] size-1.5 rounded-full" style={{ left: pos(c.absolute_difference), background: tone }} />
                        </span>
                        <span className="num text-[11.5px] text-muted-foreground">{signedPercent(c.confidence_interval_95[0])} to {signedPercent(c.confidence_interval_95[1])}</span>
                      </span>
                    )
                  },
                },
                { key: 'pv', header: 'p-value', align: 'right', cell: (v) => (v.vs_control ? v.vs_control.p_value.toFixed(3) : '') },
              ]}
            />
          )}
        </Panel>
      </div>
    </>
  )
}
