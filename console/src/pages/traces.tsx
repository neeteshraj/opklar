import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { FilterBar, FilterMenu, FilterPill } from '@/components/filters'
import { Waypoints } from '@/components/icons'
import { type Column, DataTable, Empty, Field, Lamp, Meter, Once, Panel, Segmented, Stat, StatStrip, State, toneOf, WhereChips } from '@/components/kit'
import { ProtocolBadge } from '@/components/protocol-badge'
import { SavedViews } from '@/components/saved-views'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { type LatencyBucket, type Params, type ServiceSummary, type SpanListItem, type SpanSearch, useApi } from '@/lib/api'
import { clock, compact, duration } from '@/lib/format'
import { listedProtocol } from '@/lib/protocol'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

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
  const found = result.data
  const what = search.all ? 'calls' : 'requests'
  const where = search.where ?? []
  const filtered = search.service || search.status || search.protocol || search.min_ms || search.max_ms || search.operation || search.where
  const pick = (key: string, value: string) =>
    key === 'service' ? set({ service: [value] }) : key === 'operation' ? set({ operation: value }) : set({ where: [...where.filter((w) => !w.startsWith(`${key}:`)), `${key}:${value}`] })

  return (
    <>
      <PageBar title="Traces" state={!!found?.total && <State tone={toneOf(found.errors / found.total)}>{found.errors ? `${compact(found.errors)} of ${compact(found.total)} ${what} failed` : `${compact(found.total)} ${what}, none failed`}</State>}>
        <SavedViews page="traces" search={search} apply={(s) => navigate({ search: s as never, replace: true })} />
        <TimeRangePicker max="7d" />
      </PageBar>
      <div className="page @container gap-9">
        <FilterBar>
          <FilterMenu label="Service" value={search.service} onChange={(service) => set({ service })} options={services.data?.services.map((s) => ({ value: s.service, count: s.calls }))} />
          <FilterMenu label="Outcome" single value={search.status && [search.status]} onChange={(v) => set({ status: v?.[0] as typeof search.status })} options={[{ value: 'error', label: 'Failed' }, { value: 'ok', label: 'Worked' }]} />
          <FilterPill label="Time taken" on={between(search.min_ms, search.max_ms)} onClear={() => set({ min_ms: undefined, max_ms: undefined })} className="w-72 p-3">
            <Bounds key={`${search.min_ms}-${search.max_ms}`} min={search.min_ms} max={search.max_ms} onCommit={(min_ms, max_ms) => set({ min_ms, max_ms })} />
          </FilterPill>
          <FilterPill label="Operation" on={search.operation} onClear={() => set({ operation: undefined })} className="w-72 p-3">
            <Asked key={search.operation} label="Operation" value={search.operation} placeholder="POST /checkout" onCommit={(operation) => set({ operation })} />
          </FilterPill>
          <FilterMenu
            label="Kind"
            single
            value={search.protocol && [search.protocol]}
            onChange={(v) => set({ protocol: v?.[0] as typeof search.protocol })}
            options={[{ value: 'http', label: 'HTTP' }, { value: 'grpc', label: 'gRPC' }, { value: 'messaging', label: 'Messages and events' }, { value: 'db', label: 'Databases' }]}
          />
          <FilterPill label="Attribute" on={where.length > 0 && where.join(', ')} onClear={() => set({ where: undefined })} className="w-80 p-3">
            <p className="pb-2.5 text-sm text-pretty text-muted-foreground">Only spans that carry it, like <code>service.version:3.2.0</code></p>
            <WhereChips where={where} onChange={(w) => set({ where: w.length ? w : undefined })} />
          </FilterPill>
          {filtered && <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => navigate({ search: { range: search.range, from: search.from, to: search.to, all: search.all }, replace: true })}>Clear all</Button>}
          <div className="sm:ml-auto">
            <Segmented label="Which spans" value={search.all ? 'all' : 'roots'} onChange={(v) => set({ all: v === 'all' || undefined })} options={[{ value: 'roots', label: 'Requests' }, { value: 'all', label: 'Every call in them' }]} />
          </div>
        </FilterBar>

        <Once of={[result]} rows={12}>
          {found?.total ? (
            <>
              <div className="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-9 @4xl:grid-cols-2">
                <Panel title="How long they take" bodyClassName="grid gap-6">
                  <StatStrip className="grid-cols-2 @md:grid-cols-4">
                    <Stat label="p50" value={duration(found.p50_ms)} />
                    <Stat label="p95" value={duration(found.p95_ms)} />
                    <Stat label="p99" value={duration(found.p99_ms)} />
                    <Stat label="Slowest" value={duration(found.max_ms)} />
                  </StatStrip>
                  {found.histogram.length > 0 && <Latency buckets={found.histogram} p50={found.p50_ms} p95={found.p95_ms} onPick={(b) => set({ min_ms: Math.floor(b.from_ms), max_ms: Math.ceil(b.to_ms) })} />}
                </Panel>
                <Apart filters={{ ...window, service: search.service, operation: search.operation, where: search.where }} failures={found.errors > 0} p95={found.p95_ms} onPick={pick} />
              </div>
              <Panel title={found.spans.length < found.total ? `The latest ${found.spans.length}` : 'All of them'}>
                <DataTable rows={found.spans} rowKey={(s) => s.trace_id + s.span_id} onRowClick={(s) => navigate({ to: '/traces/$traceId', params: { traceId: s.trace_id }, search: { span: s.span_id } })} columns={columns(found.spans)} />
              </Panel>
            </>
          ) : (
            <Empty icon={<Waypoints />} title={`No ${what} match`}>Widen the time range or take a filter off.</Empty>
          )}
        </Once>
      </div>
    </>
  )
}

const between = (min?: number, max?: number) => (min !== undefined && max !== undefined ? `${duration(min)} to ${duration(max)}` : min !== undefined ? `over ${duration(min)}` : max !== undefined && `up to ${duration(max)}`)

/** What one call was: whether it worked, who answered what, how long it took against the slowest here, and how much it set off. */
function columns(spans: SpanListItem[]): Column<SpanListItem>[] {
  const slowest = Math.max(1, ...spans.map((s) => s.duration_ms))
  return [
    {
      key: 'operation',
      header: 'Request',
      cell: (s) => {
        const p = listedProtocol(s.protocol, s.system)
        return (
          <span className="flex max-w-[26rem] items-center gap-2.5" title={s.name}>
            <Lamp tone={s.status_code === 2 ? 'red' : 'grey'} says={s.status_code === 2 ? 'failed' : undefined} />
            <Link to="/traces/$traceId" params={{ traceId: s.trace_id }} search={{ span: s.span_id }} tabIndex={-1} onClick={(e) => e.stopPropagation()} className="truncate font-semibold">{s.name}</Link>
            {p && p.protocol !== 'http' && <ProtocolBadge {...p} />}
          </span>
        )
      },
      sort: (s) => s.name,
    },
    {
      key: 'duration',
      header: 'Time taken',
      cell: (s) => (
        <span className="flex items-center justify-end gap-3">
          <span className="block h-2 w-28 @4xl:w-40"><span className={cn('block h-full min-w-[3px] rounded-[3px]', s.status_code === 2 ? 'bg-red' : 'bg-bar')} style={{ width: `${(s.duration_ms / slowest) * 100}%` }} /></span>
          <span className="w-16 text-foreground">{duration(s.duration_ms)}</span>
        </span>
      ),
      sort: (s) => s.duration_ms,
      align: 'right',
    },
    { key: 'service', header: 'Answered by', cell: (s) => s.service, sort: (s) => s.service },
    { key: 'answer', header: 'Answer', cell: (s) => <span className={cn('num', s.status_code === 2 && 'font-medium text-error')}>{s.http_status_code || (s.status_code === 2 ? 'failed' : '')}</span>, sort: (s) => s.http_status_code },
    {
      key: 'spans',
      header: 'Set off',
      cell: (s) =>
        s.trace_spans !== null && (
          <span className="num">
            {compact(s.trace_spans)} {s.trace_spans === 1 ? 'call' : 'calls'} in {s.trace_services} {s.trace_services === 1 ? 'service' : 'services'}
            {!!s.trace_errors && <span className="font-medium text-error">, {compact(s.trace_errors)} failed</span>}
          </span>
        ),
      sort: (s) => s.trace_spans ?? 0,
    },
    { key: 'time', header: 'At', cell: (s) => clock(s.timestamp), sort: (s) => s.timestamp, align: 'right' },
  ]
}

type Difference = { key: string; value: string; selected: number; rest: number; selected_share: number; rest_share: number }
const FEW = 5

/**
 * What sets the failed (or slow) requests apart: attribute values far commoner among them than among the
 * rest. Pressing one narrows the search to it.
 */
function Apart({ filters, failures, p95, onPick }: { filters: Params; failures: boolean; p95: number; onPick: (key: string, value: string) => void }) {
  const [by, setBy] = useState<'errors' | 'slow'>(failures ? 'errors' : 'slow')
  const [whole, setWhole] = useState(false)
  const slow = Math.max(1, Math.round(p95))
  const { data, error } = useApi<{ selected: number; rest: number; differences: Difference[] }>('/v1/traces/compare', { ...filters, by, slow_ms: by === 'slow' ? slow : undefined })
  const these = by === 'errors' ? 'failed' : 'slow'
  const all = data?.differences ?? []
  const share = (v: number) => `${Math.round(v * 100)}%`
  return (
    <Panel title={by === 'errors' ? 'What the failed ones share' : 'What the slow ones share'} actions={<Segmented label="Compare" value={by} onChange={setBy} options={[{ value: 'errors', label: 'Failed' }, { value: 'slow', label: `Over ${duration(slow)}` }]} />}>
      <Once of={[{ data, error }]} rows={FEW}>
        {!data?.selected ? (
          <Empty slim title={by === 'errors' ? 'Nothing failed' : 'Nothing that slow'}>There is nothing to compare here.</Empty>
        ) : !all.length ? (
          <Empty slim title="Nothing stands out">{data.selected === 1 ? `The one ${these} call looks` : `The ${compact(data.selected)} ${these} calls look`} like the rest.</Empty>
        ) : (
          <>
            <DataTable
              rows={whole ? all : all.slice(0, FEW)}
              rowKey={(d) => `${d.key}=${d.value}`}
              onRowClick={(d) => onPick(d.key, d.value)}
              columns={[
                { key: 'what', header: `Among ${compact(data.selected)} ${these} calls, ${compact(data.rest)} others`, cell: (d) => <span className="grid max-w-[24rem] grid-cols-[minmax(0,1fr)] py-1 leading-tight" title={`${d.key} = ${d.value}`}><span className="truncate font-semibold">{d.value}</span><span className="truncate text-xs font-normal text-muted-foreground">{d.key}</span></span> },
                { key: 'these', header: by === 'errors' ? 'Failed' : 'Slow', cell: (d) => <span className="flex items-center justify-end gap-3"><Meter value={d.selected_share} tone={by === 'errors' ? 'red' : 'amber'} className="w-20" /><span className="w-9 font-semibold text-foreground">{share(d.selected_share)}</span></span>, sort: (d) => d.selected_share, align: 'right' },
                { key: 'others', header: 'Others', cell: (d) => share(d.rest_share), sort: (d) => d.rest_share, align: 'right' },
              ]}
            />
            {all.length > FEW && <Button variant="ghost" size="sm" className="mt-1 -ml-3.5 text-muted-foreground" onClick={() => setWhole(!whole)}>{whole ? 'Show fewer' : `Show all ${all.length}`}</Button>}
          </>
        )}
      </Once>
    </Panel>
  )
}

/**
 * How long the matching requests took: bars on a logarithmic scale (ten per power of ten), failures in red at the
 * foot, with the p50 and p95 marked. Pressing a bar narrows the search to that latency.
 */
function Latency({ buckets, p50, p95, onPick }: { buckets: LatencyBucket[]; p50: number; p95: number; onPick: (b: LatencyBucket) => void }) {
  const low = Math.round(Math.log10(buckets[0]!.from_ms) * 10)
  const high = Math.round(Math.log10(buckets.at(-1)!.from_ms) * 10)
  // At least a dozen bars wide, so that requests which all took the same time read as one narrow heap.
  const room = Math.max(0, 12 - (high - low + 1))
  const first = low - Math.ceil(room / 2)
  const last = high + Math.floor(room / 2)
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
  // The whole powers of ten: 1 ms, 10 ms, 100 ms, 1 s. A short stretch has its two ends instead.
  const tens = [0.01, 0.1, 1, 10, 100, 1000, 10_000, 100_000].filter((ms) => ms >= all[0]!.from_ms * 0.99 && at(ms) < 92)
  const marks = tens.length > 1 ? tens : [all[0]!.from_ms, all.at(-1)!.to_ms]
  const bar = (b: LatencyBucket, name: string, className?: string): ReactNode => (
    <button
      type="button"
      key={b.from_ms}
      disabled={!b.count}
      onClick={() => onPick(b)}
      title={`${name}: ${compact(b.count)}${b.errors ? `, ${compact(b.errors)} failed` : ''}`}
      aria-label={`${name}: ${compact(b.count)}${b.errors ? `, ${compact(b.errors)} failed` : ''}. Show only these`}
      className={cn('flex min-w-0 flex-1 flex-col-reverse overflow-hidden rounded-t-[4px] transition-opacity enabled:hover:opacity-70', className)}
      style={{ height: `${b.count ? Math.max(3, (b.count / max) * 100) : 0}%` }}
    >
      <span className="w-full bg-red" style={{ height: `${(b.errors / Math.max(1, b.count)) * 100}%` }} />
      <span className="w-full flex-1 bg-bar" />
    </button>
  )
  return (
    <div>
      <div className="flex h-48 items-end border-b border-input pt-5">
        <div className="relative flex h-full flex-1 items-end gap-[2px]">
          {all.map((b) => bar(b, `${duration(b.from_ms)} to ${duration(b.to_ms)}`))}
          {([['p50', p50], ['p95', p95]] as const).map(([label, ms]) => (
            <span key={label} className="pointer-events-none absolute -top-5 bottom-0 border-l border-dashed border-foreground/45" style={{ left: `${at(ms)}%` }} aria-hidden>
              <span className={cn('absolute top-0 text-xs text-muted-foreground', at(ms) > 88 || (label === 'p50' && at(p95) - at(p50) < 9) ? 'right-1.5' : 'left-1.5')}>{label}</span>
            </span>
          ))}
        </div>
        {tail && bar(tail, `Over ${duration(tail.from_ms)}`, 'ml-3 max-w-6')}
      </div>
      <div className="num relative h-6 text-xs text-muted-foreground" aria-hidden>
        {marks.map((ms) => <span key={ms} className="absolute top-1.5" style={at(ms) > 92 ? { right: 0 } : { left: `${at(ms)}%` }}>{duration(ms)}</span>)}
        {tail && <span className="absolute top-1.5 right-0 bg-background pl-2">slower</span>}
      </div>
    </div>
  )
}

/** A field of a filter: taken over with Enter, or when one leaves it. */
function Asked({ label, value, placeholder, onCommit }: { label: string; value?: string; placeholder: string; onCommit: (v: string | undefined) => void }) {
  const [draft, setDraft] = useState(value ?? '')
  const commit = () => draft.trim() !== (value ?? '') && onCommit(draft.trim() || undefined)
  return <Input autoFocus aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} placeholder={placeholder} className="h-8 text-sm" />
}

/** The least and the most time a request may have taken, in milliseconds. */
function Bounds({ min, max, onCommit }: { min?: number; max?: number; onCommit: (min?: number, max?: number) => void }) {
  const [from, setFrom] = useState(min === undefined ? '' : String(min))
  const [to, setTo] = useState(max === undefined ? '' : String(max))
  const number = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? undefined : Number(s))
  return (
    <form
      className="grid grid-cols-2 items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        onCommit(number(from), number(to))
      }}
    >
      <Field label="At least, ms"><Input autoFocus aria-label="Minimum duration" inputMode="decimal" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="0" className="num h-8 text-sm" /></Field>
      <Field label="At most, ms"><Input aria-label="Maximum duration" inputMode="decimal" value={to} onChange={(e) => setTo(e.target.value)} placeholder="any" className="num h-8 text-sm" /></Field>
      <Button type="submit" size="sm" className="col-span-2">Show these</Button>
    </form>
  )
}
