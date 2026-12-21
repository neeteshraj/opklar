import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Waypoints, X } from '@/components/icons'
import { useState } from 'react'
import { Empty, ErrorBox, Loading, Panel, Segmented, ServiceName, serviceColor, Stat, StatStrip } from '@/components/kit'
import { SavedViews } from '@/components/saved-views'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { type LatencyBucket, type Params, type ServiceSummary, type SpanSearch, useApi } from '@/lib/api'
import { clock, compact, duration, percent } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'
import { ProtocolBadge } from '@/components/protocol-badge'
import { listedProtocol } from '@/lib/protocol'

export function TracesPage() {
  const search = useSearch({ from: '/traces' })
  const navigate = useNavigate({ from: '/traces' })
  const range = useTimeRange('1h', '7d')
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
      protocol: search.protocol,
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
        <SavedViews page="traces" search={search} apply={(s) => navigate({ search: s as never, replace: true })} />
        <TimeRangePicker max="7d" />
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
          <Filter title="Protocol">
            <Segmented
              label="Protocol"
              value={search.protocol ?? 'all'}
              onChange={(v) => set({ protocol: v === 'all' ? undefined : v })}
              options={[
                { value: 'all', label: 'All' },
                { value: 'http', label: 'HTTP' },
                { value: 'grpc', label: 'gRPC' },
                { value: 'messaging', label: 'Events' },
                { value: 'db', label: 'DB' },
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
          {(search.service || search.status || search.protocol || search.min_ms || search.max_ms || search.operation || search.where) && (
            <div className="p-3">
              <Button variant="ghost" size="sm" className="h-7 w-full text-[12px]" onClick={() => navigate({ search: { range: search.range, from: search.from, to: search.to }, replace: true })}>
                <X className="size-3.5" /> Clear filters
              </Button>
            </div>
          )}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
          <ErrorBox error={result.error} />
          <StatStrip loading={result.isLoading}>
            <Stat label={search.all ? 'Spans' : 'Traces'} value={compact(result.data?.total)} />
            <Stat label="Errors" value={compact(result.data?.errors)} tone={result.data?.errors ? 'error' : undefined} hint={result.data?.total ? percent(result.data.errors / result.data.total) : undefined} />
            <Stat label="p50" value={duration(result.data?.p50_ms)} />
            <Stat label="p95" value={duration(result.data?.p95_ms)} />
            <Stat label="p99" value={duration(result.data?.p99_ms)} />
            <Stat label="Max" value={duration(result.data?.max_ms)} />
          </StatStrip>
          {!!result.data?.total && (
            <WhatsDifferent
              filters={{ ...window, service: search.service, operation: search.operation, where: search.where }}
              hasErrors={result.data.errors > 0}
              p95={result.data.p95_ms}
              onPick={(key, value) =>
                key === 'service'
                  ? set({ service: [value] })
                  : key === 'operation'
                    ? set({ operation: value })
                    : set({ where: [...(search.where ?? []).filter((w) => !w.startsWith(`${key}:`)), `${key}:${value}`] })
              }
            />
          )}
          {!!result.data?.histogram.length && (
            <Panel
              title="Latency distribution"
              actions={
                (search.min_ms !== undefined || search.max_ms !== undefined) && (
                  <button type="button" className="text-[11.5px] text-primary hover:underline" onClick={() => set({ min_ms: undefined, max_ms: undefined })}>
                    Clear {duration(search.min_ms ?? 0)}–{search.max_ms ? duration(search.max_ms) : '∞'}
                  </button>
                )
              }
              bodyClassName="p-3"
            >
              <LatencyHistogram buckets={result.data.histogram} p50={result.data.p50_ms} p95={result.data.p95_ms} onPick={(b) => set({ min_ms: Math.floor(b.from_ms), max_ms: Math.ceil(b.to_ms) })} />
            </Panel>
          )}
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
                      <th className="w-[26%] px-3 font-normal">Duration</th>
                      <th className="px-3 font-normal">Size</th>
                      <th className="px-3 font-normal">Status</th>
                      <th className="px-3 font-normal">Trace</th>
                    </tr>
                  </thead>
                  <tbody>
                    {spans.map((s) => (
                      <tr key={s.span_id} className="h-8 border-b border-border/60 last:border-0 hover:bg-row-hover">
                        <td className="num px-3 whitespace-nowrap text-muted-foreground">{clock(s.timestamp)}</td>
                        <td className="max-w-40 px-3"><ServiceName name={s.service} /></td>
                        <td className="max-w-[24rem] px-3" title={s.name}>
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="num truncate">{s.name}</span>
                            {(() => {
                              const p = listedProtocol(s.protocol, s.system)
                              return p && p.protocol !== 'http' ? <ProtocolBadge {...p} /> : null
                            })()}
                          </span>
                        </td>
                        <td className="px-3">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 rounded-full bg-muted">
                              <div className="h-full rounded-full" style={{ width: `${Math.max(1, (s.duration_ms / longest) * 100)}%`, background: s.status_code === 2 ? 'var(--error)' : serviceColor(s.service) }} />
                            </div>
                            <span className="num w-16 text-right">{duration(s.duration_ms)}</span>
                          </div>
                        </td>
                        <td className="num px-3 whitespace-nowrap text-[11.5px] text-muted-foreground" title={s.trace_spans === null ? undefined : `${s.trace_spans} spans across ${s.trace_services} services`}>
                          {s.trace_spans === null ? '–' : (
                            <>
                              {s.trace_spans} <span className="text-faint">spans ·</span> {s.trace_services} <span className="text-faint">svc</span>
                              {!!s.trace_errors && <span className="ml-1.5 rounded-[3px] bg-error/15 px-1 text-error">{s.trace_errors} failed</span>}
                            </>
                          )}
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

type Difference = { key: string; value: string; selected: number; rest: number; selected_share: number; rest_share: number }

/**
 * What sets the failed (or slow) requests apart: attribute values far commoner among them than among the
 * rest. Clicking one narrows the search to it.
 */
function WhatsDifferent({ filters, hasErrors, p95, onPick }: { filters: Params; hasErrors: boolean; p95: number; onPick: (key: string, value: string) => void }) {
  const [by, setBy] = useState<'errors' | 'slow'>(hasErrors ? 'errors' : 'slow')
  const slow = Math.max(1, Math.round(p95))
  const result = useApi<{ selected: number; rest: number; differences: Difference[] }>('/v1/traces/compare', { ...filters, by, slow_ms: by === 'slow' ? slow : undefined })
  const label = by === 'errors' ? 'failed' : `slower than ${duration(slow)}`
  const diffs = result.data?.differences ?? []
  return (
    <Panel
      title="What's different"
      actions={
        <Segmented
          label="Compare"
          value={by}
          onChange={setBy}
          options={[
            { value: 'errors', label: 'Failed' },
            { value: 'slow', label: `Slower than p95` },
          ]}
        />
      }
      bodyClassName="p-0"
    >
      {result.isLoading ? (
        <Loading rows={4} />
      ) : !result.data?.selected ? (
        <Empty title={by === 'errors' ? 'Nothing failed' : 'Nothing that slow'}>No {label} requests in this search to compare.</Empty>
      ) : !diffs.length ? (
        <Empty title="Nothing stands out">The {compact(result.data.selected)} {label} requests look like the rest: no attribute value is much commoner among them.</Empty>
      ) : (
        <div>
          <p className="border-b px-3 py-2 text-[11.5px] text-faint">
            Among {compact(result.data.selected)} {label} requests against {compact(result.data.rest)} others. Click a value to search for it.
          </p>
          <ul className="text-[12px]">
            {diffs.map((d) => (
              <li key={`${d.key}=${d.value}`}>
                <button type="button" onClick={() => onPick(d.key, d.value)} className="grid w-full grid-cols-[minmax(0,1fr)_200px_140px] items-center gap-4 border-b border-border/50 px-3 py-1.5 text-left hover:bg-row-hover">
                  <span className="num min-w-0 truncate">
                    <span className="text-muted-foreground">{d.key}</span> = {d.value}
                  </span>
                  <span className="grid gap-0.5">
                    <span className="h-1.5 overflow-hidden rounded-full bg-secondary">
                      <span className="block h-full" style={{ width: `${d.selected_share * 100}%`, background: by === 'errors' ? 'var(--error)' : 'var(--warn)' }} />
                    </span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-secondary">
                      <span className="block h-full bg-faint" style={{ width: `${d.rest_share * 100}%` }} />
                    </span>
                  </span>
                  <span className="num text-right text-[11.5px] whitespace-nowrap text-muted-foreground" title={`${d.selected} of the ${label} requests, ${d.rest} of the others`}>
                    <span className={by === 'errors' ? 'text-error' : 'text-warn'}>{Math.round(d.selected_share * 100)}%</span> vs {Math.round(d.rest_share * 100)}% of others
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}

/**
 * How long the matching requests took: bars on a logarithmic scale (ten per power of ten), failures in red,
 * with the p50 and p95 marked. Clicking a bar narrows the search to that latency.
 */
function LatencyHistogram({ buckets, p50, p95, onPick }: { buckets: LatencyBucket[]; p50: number; p95: number; onPick: (b: LatencyBucket) => void }) {
  const first = Math.round(Math.log10(buckets[0]!.from_ms) * 10)
  const last = Math.round(Math.log10(buckets.at(-1)!.from_ms) * 10)
  const byIndex = new Map(buckets.map((b) => [Math.round(Math.log10(b.from_ms) * 10), b]))
  const every = Array.from({ length: last - first + 1 }, (_, i) => byIndex.get(first + i) ?? { from_ms: 10 ** ((first + i) / 10), to_ms: 10 ** ((first + i + 1) / 10), count: 0, errors: 0 })
  // A few very slow requests would stretch the axis over empty buckets: the axis ends where 99.9% of requests
  // are, and the rest share one bar at the end.
  const total = every.reduce((n, b) => n + b.count, 0)
  let seen = 0
  const cut = Math.min(every.length, every.findIndex((b) => (seen += b.count) >= total * 0.999) + 3)
  const all = every.slice(0, cut)
  const rest = every.slice(cut)
  const tail = rest.some((b) => b.count) ? { from_ms: rest[0]!.from_ms, to_ms: rest.at(-1)!.to_ms, count: rest.reduce((n, b) => n + b.count, 0), errors: rest.reduce((n, b) => n + b.errors, 0) } : null
  const max = Math.max(...all.map((b) => b.count), tail?.count ?? 0)
  const at = (ms: number) => ((Math.log10(Math.max(ms, all[0]!.from_ms)) * 10 - first) / all.length) * 100
  return (
    <div className="grid gap-1.5">
      <div className="flex h-24 items-end">
      <div className="relative flex h-full flex-1 items-end gap-px">
        {all.map((b) => (
          <button
            type="button"
            key={b.from_ms}
            disabled={!b.count}
            onClick={() => onPick(b)}
            title={`${duration(b.from_ms)}–${duration(b.to_ms)}: ${compact(b.count)} requests${b.errors ? `, ${compact(b.errors)} failed` : ''}`}
            className="flex min-w-0 flex-1 flex-col-reverse overflow-hidden rounded-t-[2px] enabled:cursor-pointer enabled:hover:opacity-75"
            style={{ height: `${b.count ? Math.max(3, (b.count / max) * 100) : 0}%` }}
          >
            <span className="w-full bg-error" style={{ height: `${(b.errors / Math.max(1, b.count)) * 100}%` }} />
            <span className="w-full flex-1 bg-primary/70" />
          </button>
        ))}
        {[
          ['p50', p50],
          ['p95', p95],
        ].map(([label, ms]) => (
          <span key={label} className="pointer-events-none absolute top-0 bottom-0 border-l border-dashed border-foreground/40" style={{ left: `${at(ms as number)}%` }}>
            <span className="num absolute -top-0.5 left-1 text-[10.5px] whitespace-nowrap text-muted-foreground">
              {label} {duration(ms as number)}
            </span>
          </span>
        ))}
      </div>
        {tail && (
          <button
            type="button"
            onClick={() => onPick(tail)}
            title={`Slower than ${duration(tail.from_ms)}, up to ${duration(tail.to_ms)}: ${compact(tail.count)} requests${tail.errors ? `, ${compact(tail.errors)} failed` : ''}`}
            className="ml-2 flex w-4 shrink-0 cursor-pointer flex-col-reverse overflow-hidden rounded-t-[2px] border-l border-dashed border-foreground/30 pl-px hover:opacity-75"
            style={{ height: `${Math.max(3, (tail.count / max) * 100)}%` }}
          >
            <span className="w-full bg-error" style={{ height: `${(tail.errors / Math.max(1, tail.count)) * 100}%` }} />
            <span className="w-full flex-1 bg-warn/70" />
          </button>
        )}
      </div>
      <div className="num flex justify-between text-[10.5px] text-faint">
        <span>{duration(all[0]!.from_ms)}</span>
        <span>{duration(all[Math.floor(all.length / 2)]!.from_ms)}</span>
        <span>
          {duration(all.at(-1)!.to_ms)}
          {tail && <span className="ml-3 text-warn">+{compact(tail.count)} slower, up to {duration(tail.to_ms)}</span>}
        </span>
      </div>
    </div>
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
