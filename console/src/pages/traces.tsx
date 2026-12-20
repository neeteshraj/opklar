import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Waypoints, X } from 'lucide-react'
import { useState } from 'react'
import { Empty, ErrorBox, Loading, Panel, Segmented, ServiceName, serviceColor, Stat, StatStrip } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { type ServiceSummary, type SpanSearch, useApi } from '@/lib/api'
import { clock, compact, duration, percent } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

export function TracesPage() {
  const search = useSearch({ from: '/traces' })
  const navigate = useNavigate({ from: '/traces' })
  const range = useTimeRange()
  const window = { from: iso(range.from), to: iso(range.to) }
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', window)
  const result = useApi<SpanSearch>(
    '/v1/traces',
    {
      ...window,
      service: search.service,
      operation: search.operation,
      status: search.status,
      min_ms: search.min_ms,
      max_ms: search.max_ms,
      where: search.where,
      root: search.all ? 'false' : 'true',
      limit: 200,
    },
    { refetchInterval: 15_000 },
  )
  const spans = result.data?.spans ?? []
  const longest = Math.max(1, ...spans.map((s) => s.duration_ms))
  const selected = new Set(search.service ?? [])

  return (
    <>
      <PageBar title="Traces">
        <TimeRangePicker />
      </PageBar>
      <div className="flex min-h-[calc(100svh-48px)]">
        <aside aria-label="Filters" className="w-[232px] shrink-0 border-r bg-panel">
          <Filter title="Service">
            {(services.data?.services ?? []).map((s) => (
              <label key={s.service} className="flex h-7 cursor-pointer items-center gap-2 rounded-[3px] px-1 text-[12.5px] hover:bg-row-hover">
                <Checkbox
                  checked={selected.has(s.service)}
                  onCheckedChange={(on) => {
                    const next = new Set(selected)
                    if (on) next.add(s.service)
                    else next.delete(s.service)
                    set({ service: next.size ? [...next] : undefined })
                  }}
                />
                <ServiceName name={s.service} className="flex-1" />
                <span className="num text-[11px] text-faint">{compact(s.calls)}</span>
              </label>
            ))}
          </Filter>
          <Filter title="Status">
            <Segmented
              label="Status"
              value={search.status ?? 'all'}
              onChange={(v) => set({ status: v === 'all' ? undefined : v })}
              options={[
                { value: 'all', label: 'All' },
                { value: 'error', label: 'Error' },
                { value: 'ok', label: 'Ok' },
              ]}
            />
          </Filter>
          <Filter title="Duration (ms)">
            <div className="flex items-center gap-1.5">
              <NumberField label="Minimum duration" value={search.min_ms} onCommit={(v) => set({ min_ms: v })} placeholder="min" />
              <span className="text-faint">–</span>
              <NumberField label="Maximum duration" value={search.max_ms} onCommit={(v) => set({ max_ms: v })} placeholder="max" />
            </div>
          </Filter>
          <Filter title="Operation">
            <TextField label="Operation" value={search.operation} onCommit={(v) => set({ operation: v })} placeholder="e.g. POST /checkout" />
          </Filter>
          <Filter title="Spans">
            <Segmented label="Which spans" value={search.all ? 'all' : 'roots'} onChange={(v) => set({ all: v === 'all' || undefined })} options={[{ value: 'roots', label: 'Trace roots' }, { value: 'all', label: 'All spans' }]} />
          </Filter>
          {(search.service || search.status || search.min_ms || search.max_ms || search.operation || search.where) && (
            <div className="p-3">
              <Button variant="ghost" size="sm" className="h-7 w-full text-[12px]" onClick={() => navigate({ search: { range: search.range, from: search.from, to: search.to }, replace: true })}>
                <X className="size-3.5" /> Clear filters
              </Button>
            </div>
          )}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
          <ErrorBox error={result.error} />
          <StatStrip>
            <Stat label={search.all ? 'Spans' : 'Traces'} value={compact(result.data?.total)} />
            <Stat label="Errors" value={compact(result.data?.errors)} tone={result.data?.errors ? 'error' : undefined} hint={result.data?.total ? percent(result.data.errors / result.data.total) : undefined} />
            <Stat label="p50" value={duration(result.data?.p50_ms)} />
            <Stat label="p95" value={duration(result.data?.p95_ms)} />
            <Stat label="p99" value={duration(result.data?.p99_ms)} />
            <Stat label="Max" value={duration(result.data?.max_ms)} />
          </StatStrip>
          <Panel title={result.data ? `Latest ${spans.length} of ${compact(result.data.total)}` : 'Results'} bodyClassName="p-0">
            {result.isLoading ? (
              <Loading rows={10} />
            ) : spans.length === 0 ? (
              <Empty icon={<Waypoints className="size-5" />} title="No traces match">
                Widen the time range or remove a filter.
              </Empty>
            ) : (
              <div className="scrollbar-thin overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead>
                    <tr className="h-8 border-b text-muted-foreground">
                      <th className="px-3 font-normal">Time</th>
                      <th className="px-3 font-normal">Service</th>
                      <th className="px-3 font-normal">Operation</th>
                      <th className="w-[28%] px-3 font-normal">Duration</th>
                      <th className="px-3 font-normal">Status</th>
                      <th className="px-3 font-normal">Trace</th>
                    </tr>
                  </thead>
                  <tbody>
                    {spans.map((s) => (
                      <tr key={s.span_id} className="h-8 border-b border-border/60 last:border-0 hover:bg-row-hover">
                        <td className="num px-3 whitespace-nowrap text-muted-foreground">{clock(s.timestamp)}</td>
                        <td className="max-w-40 px-3"><ServiceName name={s.service} /></td>
                        <td className="num max-w-[22rem] truncate px-3" title={s.name}>
                          {s.name}
                        </td>
                        <td className="px-3">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 rounded-full bg-muted">
                              <div className="h-full rounded-full" style={{ width: `${Math.max(1, (s.duration_ms / longest) * 100)}%`, background: s.status_code === 2 ? 'var(--error)' : serviceColor(s.service) }} />
                            </div>
                            <span className="num w-16 text-right">{duration(s.duration_ms)}</span>
                          </div>
                        </td>
                        <td className="px-3 whitespace-nowrap">
                          <StatusCell code={s.status_code} http={s.http_status_code} method={s.http_method} />
                        </td>
                        <td className="px-3">
                          <Link
                            to="/traces/$traceId"
                            params={{ traceId: s.trace_id }}
                            search={{ span: s.span_id }}
                            className="num text-[12px] text-primary hover:underline"
                          >
                            {s.trace_id.slice(0, 12)}
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </>
  )
}

function StatusCell({ code, http, method }: { code: number; http: number; method: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className={cn('size-1.5 rounded-full', code === 2 ? 'bg-error' : 'bg-ok')} />
      {http ? <span className={cn('num', http >= 500 ? 'text-error' : http >= 400 ? 'text-warn' : 'text-muted-foreground')}>{method} {http}</span> : <span className="text-muted-foreground">{code === 2 ? 'Error' : 'Ok'}</span>}
    </span>
  )
}

function Filter({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b px-3 py-3">
      <div className="mb-2 text-[11px] font-medium tracking-[0.04em] text-faint uppercase">{title}</div>
      {children}
    </div>
  )
}

function NumberField({ value, onCommit, placeholder, label }: { value?: number; onCommit: (v: number | undefined) => void; placeholder: string; label: string }) {
  const [draft, setDraft] = useState(value === undefined ? '' : String(value))
  const commit = () => onCommit(draft.trim() === '' || Number.isNaN(Number(draft)) ? undefined : Number(draft))
  return <Input aria-label={label} inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} placeholder={placeholder} className="num h-7 rounded-md text-[12px]" />
}

function TextField({ value, onCommit, placeholder, label }: { value?: string; onCommit: (v: string | undefined) => void; placeholder: string; label: string }) {
  const [draft, setDraft] = useState(value ?? '')
  const commit = () => onCommit(draft.trim() || undefined)
  return <Input aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} placeholder={placeholder} className="num h-7 rounded-md text-[12px]" />
}
