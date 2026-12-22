import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { ArrowLeft, BellRing, Bug, CheckCheck, EyeOff, Play, RotateCcw, Search, Waypoints } from '@/components/icons'
import { type ReactNode, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { TimeSeries } from '@/components/chart'
import { DataTable, Empty, ErrorBox, Loading, Panel, Segmented, ServiceName, Stat, StatStrip } from '@/components/kit'
import { SavedViews } from '@/components/saved-views'
import { StackTrace } from '@/components/stack-trace'
import { WatchPanel } from '@/components/replay-links'
import { ImpactPanel } from '@/components/impact'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { api, type ExceptionDetail, type ExceptionGroup, type ExceptionStatus, useApi } from '@/lib/api'
import { ago, clock, compact, percent } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

const STATUS: Record<ExceptionStatus, { label: string; className: string } | null> = {
  unresolved: null,
  regressed: { label: 'Regressed', className: 'bg-error/15 text-error' },
  resolved: { label: 'Resolved', className: 'bg-ok/15 text-ok' },
  ignored: { label: 'Ignored', className: 'bg-secondary text-faint' },
}
function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex h-[18px] shrink-0 items-center rounded-[3px] px-1.5 text-[10.5px] font-medium', className)}>{children}</span>
}
function StatusTag({ status }: { status: ExceptionStatus }) {
  const s = STATUS[status]
  return s ? <Tag className={s.className}>{s.label}</Tag> : null
}
// "New": first seen within the last day, across all retention.
const isNew = (firstSeen: string) => Date.now() - Date.parse(firstSeen) < 86_400_000

/** Bars of occurrences per bucket across the column, scaled to the group's own peak; quiet buckets show as ticks. */
function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const max = Math.max(1, ...values)
  const step = 100 / Math.max(1, values.length)
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" className={cn('h-6 w-full max-w-[260px]', className)} aria-hidden="true">
      {values.map((v, i) => (
        <rect key={i} x={i * step + step * 0.15} y={v ? 24 - Math.max(2, (v / max) * 24) : 23} width={step * 0.7} height={v ? Math.max(2, (v / max) * 24) : 1} className={v ? 'fill-error/75' : 'fill-foreground/10'} />
      ))}
    </svg>
  )
}

export function ExceptionsPage() {
  const search = useSearch({ from: '/exceptions' })
  const navigate = useNavigate({ from: '/exceptions' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const range = useTimeRange('24h', '7d')
  const status = search.status ?? 'open'
  const list = useApi<{ groups: ExceptionGroup[]; interval_seconds: number }>(
    '/v1/exceptions',
    { from: iso(range.from), to: iso(range.to), status, origin: search.origin ? 'true' : undefined, q: search.q, service: search.service, trace_id: search.trace_id },
    { refetchInterval: 30_000 },
  )
  const groups = list.data?.groups ?? []
  const open = (fp: string) => navigate({ to: '/exceptions/$fingerprint', params: { fingerprint: fp }, search: { range: search.range, from: search.from, to: search.to } })

  return (
    <>
      <PageBar title="Exceptions">
        <SavedViews page="exceptions" search={search} apply={(s) => navigate({ search: s as never, replace: true })} />
        <TimeRangePicker fallback="24h" max="7d" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Status"
            value={status}
            onChange={(s) => set({ status: s === 'open' ? undefined : s })}
            options={[
              { value: 'open', label: 'Open' },
              { value: 'resolved', label: 'Resolved' },
              { value: 'ignored', label: 'Ignored' },
              { value: 'all', label: 'All' },
            ]}
          />
          <label className="flex h-8 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-[12px]" title="Leave out the same failure recorded again by each caller it passed through">
            <Checkbox checked={!!search.origin} onCheckedChange={(on) => set({ origin: on ? true : undefined })} />
            Only where it started
          </label>
          <SearchBox value={search.q} onCommit={(q) => set({ q })} />
          {search.trace_id && (
            <Button variant="outline" size="sm" className="h-8 gap-1.5 rounded-md text-[12px]" onClick={() => set({ trace_id: undefined })}>
              In trace {search.trace_id.slice(0, 8)}… ✕
            </Button>
          )}
          {search.service?.map((s) => (
            <Button key={s} variant="outline" size="sm" className="h-8 gap-1.5 rounded-md text-[12px]" onClick={() => set({ service: search.service!.filter((x) => x !== s).length ? search.service!.filter((x) => x !== s) : undefined })}>
              <ServiceName name={s} /> ✕
            </Button>
          ))}
        </div>
        <ErrorBox error={list.error} />
        <Panel bodyClassName="p-1">
          {list.isLoading ? (
            <Loading rows={8} />
          ) : (
            <DataTable
              rows={groups}
              rowKey={(g) => g.fingerprint}
              onRowClick={(g) => open(g.fingerprint)}
              initialSort={{ key: 'events', desc: true }}
              empty={
                <Empty icon={<Bug className="size-5" />} title={status === 'open' ? 'No open exceptions' : 'Nothing here'}>
                  Exceptions recorded on spans (span.recordException) and logs with exception.* attributes appear here, grouped by cause.
                </Empty>
              }
              columns={[
                {
                  key: 'exception',
                  header: 'Exception',
                  cell: (g) => (
                    <div className="flex min-w-0 max-w-[640px] flex-col gap-0.5 py-0.5">
                      <span className="flex items-center gap-1.5">
                        <span className="font-medium">{g.type}</span>
                        <StatusTag status={g.status} />
                        {isNew(g.first_seen) && g.status !== 'regressed' && <Tag className="bg-primary/15 text-primary">New</Tag>}
                        {g.origin_share === 0 && <Tag className="bg-secondary text-faint">passed up</Tag>}
                      </span>
                      <span className="truncate text-muted-foreground">{g.message || '—'}</span>
                      <span className="flex items-center gap-2 text-[11.5px] text-faint">
                        {g.services.map((s) => <ServiceName key={s} name={s} />)}
                        <span className="num truncate">{g.culprit}</span>
                      </span>
                    </div>
                  ),
                  sort: (g) => g.type,
                },
                { key: 'trend', header: 'Trend', cell: (g) => <Sparkline values={g.trend} /> },
                { key: 'events', header: 'Events', align: 'right', cell: (g) => compact(g.events), sort: (g) => g.events },
                { key: 'users', header: 'Users', align: 'right', cell: (g) => (g.users ? compact(g.users) : <span className="text-faint">–</span>), sort: (g) => g.users },
                { key: 'last', header: 'Last seen', align: 'right', cell: (g) => <span className="text-muted-foreground">{ago(g.last_seen)}</span>, sort: (g) => g.last_seen },
                { key: 'first', header: 'First seen', align: 'right', cell: (g) => <span className="text-muted-foreground">{ago(g.first_seen)}</span>, sort: (g) => g.first_seen },
              ]}
            />
          )}
        </Panel>
      </div>
    </>
  )
}

function SearchBox({ value, onCommit }: { value?: string; onCommit: (v: string | undefined) => void }) {
  const [draft, setDraft] = useState(value ?? '')
  useEffect(() => setDraft(value ?? ''), [value])
  return (
    <form
      className="relative min-w-[260px] flex-1"
      onSubmit={(e) => {
        e.preventDefault()
        onCommit(draft.trim() || undefined)
      }}
    >
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
      <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Search type, message or code location" aria-label="Search exceptions" className="num h-8 rounded-md pl-8 text-[12.5px]" />
    </form>
  )
}

export function ExceptionPage() {
  const { fingerprint } = useParams({ from: '/exceptions/$fingerprint' })
  const search = useSearch({ from: '/exceptions/$fingerprint' })
  const queryClient = useQueryClient()
  const canTriage = useCan('exceptions:triage')
  const canAlert = useCan('alerts:write')
  const range = useTimeRange('24h', '7d')
  const path = `/v1/exceptions/${fingerprint}`
  const q = useApi<ExceptionDetail>(path, { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const d = q.data
  if (!d) return q.error ? <div className="p-4"><ErrorBox error={q.error} /></div> : <Loading />

  const setStatus = (status: 'resolved' | 'ignored' | 'unresolved') =>
    api(`${path}/status`, {}, { method: 'PUT', body: { status } }).then(
      () => {
        toast.success(status === 'resolved' ? 'Resolved. It reopens as a regression if it happens again.' : status === 'ignored' ? 'Ignored' : 'Reopened')
        queryClient.invalidateQueries({ queryKey: [path] })
        queryClient.invalidateQueries({ queryKey: ['/v1/exceptions'] })
      },
      (e: Error) => toast.error(e.message),
    )
  const origin = d.related.find((r) => r.fingerprint === d.fingerprint)
  const traces = origin?.traces ?? 0
  const startedHere = origin ? origin.first / Math.max(1, origin.traces) : null
  const cause = d.related.filter((r) => r.fingerprint !== d.fingerprint && r.first > 0)[0]
  const keep = { range: search.range, from: search.from, to: search.to }

  return (
    <>
      <PageBar
        back={
          <Link to="/exceptions" search={keep} aria-label="All exceptions" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={
          <span className="flex items-center gap-2">
            {d.type}
            <StatusTag status={d.status} />
          </span>
        }
      >
        {canAlert && (
        <Button asChild variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]">
          <Link to="/alerts" search={{ create: true, name: `${d.type} in ${d.service}`, query: { source: 'exceptions', measure: 'count', fingerprint: d.fingerprint } }}>
            <BellRing className="size-3.5" /> Alert me
          </Link>
        </Button>
        )}
        {canTriage && (
        <>
        {d.status === 'resolved' || d.status === 'ignored' ? (
          <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setStatus('unresolved')}>
            <RotateCcw className="size-3.5" /> Reopen
          </Button>
        ) : (
          <>
            <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setStatus('ignored')}>
              <EyeOff className="size-3.5" /> Ignore
            </Button>
            <Button size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setStatus('resolved')}>
              <CheckCheck className="size-3.5" /> Resolve
            </Button>
          </>
        )}
        </>
        )}
        <TimeRangePicker fallback="24h" max="7d" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <div className="grid gap-1">
          <p className="num text-[14px] break-words">{d.message || <span className="text-faint">no message</span>}</p>
          <p className="flex flex-wrap items-center gap-2 text-[12px] text-faint">
            <ServiceName name={d.service} />
            <span className="num">{d.culprit}</span>
            {d.status === 'regressed' && d.status_changed_at && <span className="text-error">resolved {ago(d.status_changed_at)}, then seen again</span>}
          </p>
        </div>
        <StatStrip>
          <Stat label="Events" value={compact(d.events)} hint="in this range" />
          <Stat label="Users affected" value={d.users ? compact(d.users) : '–'} hint="enduser.id or user.id" />
          <Stat label="First seen" value={ago(d.first_seen)} hint={clock(d.first_seen)} />
          <Stat label="Last seen" value={ago(d.last_seen || d.at)} hint={clock(d.last_seen || d.at)} />
          <Stat
            label="Thrown here"
            value={startedHere === null ? '–' : percent(startedHere)}
            tone={startedHere !== null && startedHere < 0.5 ? 'warn' : undefined}
            hint={traces ? `of ${compact(traces)} traces` : d.source === 'page' ? 'in the browser' : 'not in a trace'}
          />
        </StatStrip>

        {cause && startedHere !== null && startedHere < 0.5 && (
          <Panel bodyClassName="flex flex-wrap items-center gap-2 p-3 text-[12.5px]">
            <span className="text-muted-foreground">Usually passed up from</span>
            <Link to="/exceptions/$fingerprint" params={{ fingerprint: cause.fingerprint }} search={keep} className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline">
              {cause.type} in {cause.service}
            </Link>
            <span className="text-faint">: it started {cause.first} of the {cause.traces} traces both appear in. Fixing that one fixes this.</span>
          </Panel>
        )}

        <Panel title="Occurrences" bodyClassName="p-3">
          <TimeSeries times={d.series.map(([t]) => t)} area height={140} format={(v) => compact(v)} series={[{ label: 'events', color: 'var(--error)', values: d.series.map(([, n]) => n) }]} />
        </Panel>

        <ImpactPanel from={iso(range.from)} to={iso(range.to)} fingerprint={fingerprint} title="People it hit" note="in this range" />
        <WatchPanel path={`/v1/replays/by-exception/${fingerprint}`} params={{ from: iso(range.from), to: iso(range.to) }} />

        <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Panel title="Stack trace" actions={<span className="text-[11.5px] text-faint">latest, {ago(d.at)}</span>} bodyClassName="p-0">
            <StackTrace text={d.stacktrace} type={d.type} message={d.message} release={d.resource?.['service.version'] ?? ''} />
          </Panel>
          <div className="grid content-start gap-3">
            {d.related.length > 1 && (
              <Panel title="In the same traces" bodyClassName="grid gap-1 p-2">
                {d.related.map((r) => (
                  <Link
                    key={r.fingerprint}
                    to="/exceptions/$fingerprint"
                    params={{ fingerprint: r.fingerprint }}
                    search={keep}
                    className={cn('grid gap-1 rounded-[3px] px-2 py-1.5 hover:bg-row-hover', r.fingerprint === d.fingerprint && 'bg-accent')}
                  >
                    <span className="flex items-center justify-between gap-2 text-[12.5px]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <ServiceName name={r.service} />
                        <span className="truncate text-muted-foreground">{r.type}</span>
                      </span>
                      <span className="num shrink-0 text-[11px] text-faint">started {r.first}/{r.traces}</span>
                    </span>
                    <span className="h-1 overflow-hidden rounded-full bg-secondary">
                      <span className="block h-full rounded-full bg-error/70" style={{ width: `${(r.first / Math.max(1, r.traces)) * 100}%` }} />
                    </span>
                  </Link>
                ))}
              </Panel>
            )}
            {Object.keys(d.dimensions).length > 0 && (
              <Panel title="Where it happens" bodyClassName="grid gap-3 p-3">
                {['service', 'operation', 'http.route', 'service.version', 'browser', 'environment', 'host']
                  .filter((k) => d.dimensions[k])
                  .map((key) => (
                    <Breakdown key={key} title={key} values={d.dimensions[key]!} total={d.events} />
                  ))}
              </Panel>
            )}
          </div>
        </div>

        {d.messages.length > 1 && (
          <Panel title="Messages" bodyClassName="p-1">
            <DataTable
              rows={d.messages}
              rowKey={(m) => m.message}
              columns={[
                { key: 'message', header: 'Wording', cell: (m) => <span className="num">{m.message || '—'}</span> },
                { key: 'n', header: 'Events', align: 'right', cell: (m) => compact(m.n), sort: (m) => m.n },
                { key: 'share', header: 'Share', align: 'right', cell: (m) => percent(m.n / Math.max(1, d.events)) },
              ]}
            />
          </Panel>
        )}

        <Panel title="Recent occurrences" bodyClassName="p-1">
          <DataTable
            rows={d.recent}
            rowKey={(r) => `${r.at}${r.span_id}`}
            columns={[
              { key: 'at', header: 'When', cell: (r) => <span className="num text-muted-foreground">{clock(r.at)}</span> },
              { key: 'service', header: 'Service', cell: (r) => <ServiceName name={r.service} /> },
              { key: 'operation', header: 'Operation', cell: (r) => <span className="num">{r.operation || '–'}</span> },
              { key: 'message', header: 'Message', cell: (r) => <span className="text-muted-foreground">{r.message}</span> },
              { key: 'user', header: 'User', cell: (r) => <span className="num text-muted-foreground">{r.user || '–'}</span> },
              {
                key: 'trace',
                header: '',
                align: 'right',
                cell: (r) =>
                  r.source === 'span' && r.trace_id ? (
                    <Link to="/traces/$traceId" params={{ traceId: r.trace_id }} search={{ span: r.span_id }} className="inline-flex items-center gap-1 text-primary hover:underline">
                      <Waypoints className="size-3.5" /> Trace
                    </Link>
                  ) : r.source === 'page' ? (
                    <Link to="/replays/$id" params={{ id: r.session_id }} search={{ at: r.at }} className="inline-flex items-center gap-1 text-primary hover:underline">
                      <Play className="size-3.5" /> Replay
                    </Link>
                  ) : (
                    <span className="text-faint">log</span>
                  ),
              },
            ]}
          />
        </Panel>
      </div>
    </>
  )
}

function Breakdown({ title, values, total }: { title: string; values: { value: string; n: number }[]; total: number }) {
  return (
    <div className="grid gap-1.5">
      <span className="num text-[11px] text-faint">{title}</span>
      {values.map((v) => (
        <div key={v.value} className="grid gap-0.5 text-[12px]">
          <span className="flex justify-between gap-2">
            <span className="num truncate">{v.value}</span>
            <span className="num shrink-0 text-faint">{percent(v.n / Math.max(1, total))}</span>
          </span>
          <span className="h-1 overflow-hidden rounded-full bg-secondary">
            <span className="block h-full rounded-full bg-primary/70" style={{ width: `${(v.n / Math.max(1, total)) * 100}%` }} />
          </span>
        </div>
      ))}
    </div>
  )
}

/** The trace as recorded, with each frame on its own line; library and runtime frames are dimmed. */
