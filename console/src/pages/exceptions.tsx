import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { TimeSeries } from '@/components/chart'
import { FilterBar, FilterMenu, SearchBox } from '@/components/filters'
import { BellRing, Bug, CheckCheck, EyeOff, RotateCcw } from '@/components/icons'
import { ImpactPanel } from '@/components/impact'
import { Chip, type Column, DataTable, Empty, ErrorBox, Lamp, Loading, Meter, Once, Panel, Segmented, State, type Tone } from '@/components/kit'
import { useDeployMarkers } from '@/components/metric-chart'
import { WatchPanel } from '@/components/replay-links'
import { SavedViews } from '@/components/saved-views'
import { PageBar } from '@/components/shell'
import { StackTrace } from '@/components/stack-trace'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { ApiError, api, type ExceptionDetail, type ExceptionGroup, type ExceptionStatus, type ServiceSummary, useApi } from '@/lib/api'
import type { Deployment } from '@/lib/attention'
import { ago, clock, compact, moment, percent, roughly } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso, type TimeSearch } from '@/lib/time'
import { cn } from '@/lib/utils'

const DAY = 86_400_000
/** The server lists the most frequent ones, and no more than this. */
const MOST = 200
/** New: never seen before the last day, in everything that is kept. */
const isNew = (e: { status: ExceptionStatus; first_seen: string }) => e.status === 'unresolved' && Date.now() - Date.parse(e.first_seen) < DAY

/** How a group stands, in the order of what needs somebody first: its light, and the word for it. */
const STANDS: Record<'back' | 'new' | 'open' | 'passed' | 'resolved' | 'ignored', [Tone, string]> = {
  back: ['red', 'came back'],
  new: ['red', 'new'],
  open: ['amber', ''],
  passed: ['grey', 'passed on'],
  resolved: ['green', 'resolved'],
  ignored: ['grey', 'ignored'],
}
const standOf = (g: ExceptionGroup) => (g.status === 'regressed' ? 'back' : g.status !== 'unresolved' ? g.status : g.origin_share === 0 ? 'passed' : isNew(g) ? 'new' : 'open')
const rank = (g: ExceptionGroup) => Object.keys(STANDS).indexOf(standOf(g))

export function ExceptionsPage() {
  const search = useSearch({ from: '/exceptions' })
  const navigate = useNavigate({ from: '/exceptions' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const range = useTimeRange('24h', '7d')
  const window = { from: iso(range.from), to: iso(range.to) }
  const status = search.status ?? 'open'
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', window)
  const list = useApi<{ groups: ExceptionGroup[]; interval_seconds: number }>(
    '/v1/exceptions',
    { ...window, status, origin: search.origin ? 'true' : undefined, q: search.q, service: search.service, trace_id: search.trace_id },
    { refetchInterval: 30_000 },
  )
  const groups = [...(list.data?.groups ?? [])].sort((a, b) => rank(a) - rank(b) || b.events - a.events)
  const many = (stand: keyof typeof STANDS) => groups.filter((g) => standOf(g) === stand).length
  const urgent = (['new', 'back'] as const).filter(many).map((stand) => `${many(stand)} ${STANDS[stand][1]}`).join(', ')
  const narrowed = !!(search.origin || search.q || search.service || search.trace_id)
  // Also those that send no spans, only logs with an exception in them.
  const names = [...new Set([...(services.data?.services ?? []).map((s) => s.service), ...groups.flatMap((g) => g.services)])].sort()

  return (
    <>
      <PageBar
        title="Exceptions"
        state={
          urgent ? (
            <State tone="red">{urgent}</State>
          ) : groups.length ? (
            <>{groups.length}{groups.length === MOST && '+'} {status === 'all' ? 'in all' : status}{status === 'open' && ', none of them new'}</>
          ) : (
            list.data && !list.error && status === 'open' && !narrowed && <State tone="green">None open</State>
          )
        }
      >
        <SavedViews page="exceptions" search={search} apply={(s) => navigate({ search: s as never, replace: true })} />
        <TimeRangePicker fallback="24h" max="7d" />
      </PageBar>
      <div className="page gap-6">
        <FilterBar>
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
          <FilterMenu label="Service" value={search.service} onChange={(service) => set({ service })} options={names.map((value) => ({ value }))} />
          <Button variant={search.origin ? 'default' : 'outline'} size="sm" aria-pressed={!!search.origin} title="Without the same failure recorded again by each caller it passed through" onClick={() => set({ origin: search.origin ? undefined : true })}>
            Only where it started
          </Button>
          {search.trace_id && (
            <Chip label="Clear the trace" onRemove={() => set({ trace_id: undefined })}>
              Trace <Link to="/traces/$traceId" params={{ traceId: search.trace_id }} className="font-mono text-xs underline decoration-faint underline-offset-3 hover:decoration-current">{search.trace_id.slice(0, 12)}</Link>
            </Chip>
          )}
          <SearchBox value={search.q} onCommit={(q) => set({ q })} placeholder="Search type, message or place in the code" label="Search exceptions" className="max-sm:w-full sm:ml-auto" />
        </FilterBar>
        <Once of={[list]} rows={9}>
          <DataTable
            rows={groups}
            rowKey={(g) => g.fingerprint}
            onRowClick={(g) => navigate({ to: '/exceptions/$fingerprint', params: { fingerprint: g.fingerprint }, search: { range: search.range, from: search.from, to: search.to } })}
            empty={
              narrowed ? (
                <Empty icon={<Bug />} title="Nothing matches">Take a filter off, or widen the time range.</Empty>
              ) : (
                <Empty icon={<Bug />} title={status === 'all' ? 'No exceptions in this range' : `No ${status} exceptions`}>
                  An exception shows here once a span records it with <code>recordException</code>, or a log line carries <code>exception.type</code>. The same cause is one line.
                </Empty>
              )
            }
            columns={COLUMNS}
          />
          {groups.length === MOST && <p className="text-sm text-muted-foreground">These are the {MOST} that happened most often. Narrow the search to see others.</p>}
        </Once>
      </div>
    </>
  )
}

const COLUMNS: Column<ExceptionGroup>[] = [
  {
    key: 'exception',
    header: 'Exception',
    cell: (g) => {
      const [tone, word] = STANDS[standOf(g)]
      return (
        <span className="grid max-w-[27rem] min-w-[min(18rem,62vw)] grid-cols-[9px_minmax(0,1fr)] items-baseline gap-x-3 py-2">
          <Lamp tone={tone} says={word ? undefined : 'open'} className="self-center" />
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate font-semibold">{g.type}</span>
            {word && <span className={cn('shrink-0 text-sm font-normal text-muted-foreground', tone === 'red' && word !== 'new' && 'font-medium text-error')}>{word}</span>}
          </span>
          <span className="col-start-2 truncate text-sm font-normal text-muted-foreground" title={g.message}>{g.message || 'no message'}</span>
        </span>
      )
    },
    sort: (g) => g.type,
  },
  {
    key: 'where',
    header: 'Where',
    cell: (g) => (
      <span className="grid max-w-60 min-w-32">
        <span className="truncate">{g.services.join(', ')}</span>
        <code className="truncate font-mono text-xs" title={g.culprit}>{g.culprit.replace(/^at /, '')}</code>
      </span>
    ),
    sort: (g) => g.services[0] ?? '',
  },
  { key: 'when', header: 'When', cell: (g) => <Trend times={g.trend} /> },
  { key: 'events', header: 'Times', cell: (g) => <span className="text-foreground">{compact(g.events)}</span>, sort: (g) => g.events, align: 'right' },
  { key: 'users', header: 'People', cell: (g) => (g.users ? compact(g.users) : '–'), sort: (g) => g.users, align: 'right' },
  { key: 'first', header: 'First seen', cell: (g) => ago(g.first_seen), sort: (g) => g.first_seen, align: 'right' },
  { key: 'last', header: 'Last seen', cell: (g) => ago(g.last_seen), sort: (g) => g.last_seen, align: 'right' },
]

/** How often it happened in each stretch of the range, against its own busiest one. */
function Trend({ times }: { times: number[] }) {
  const most = Math.max(...times)
  return (
    <span className="flex h-6 w-44 items-end gap-px" aria-hidden>
      {times.map((n, i) => <span key={i} className={cn('flex-1 rounded-[1px]', n ? 'min-h-[3px] bg-red' : 'h-px bg-bar')} style={n ? { height: `${(n / most) * 100}%` } : undefined} />)}
    </span>
  )
}

export function ExceptionPage() {
  const { fingerprint } = useParams({ from: '/exceptions/$fingerprint' })
  const keep = useSearch({ from: '/exceptions/$fingerprint' })
  const queryClient = useQueryClient()
  const canTriage = useCan('exceptions:triage')
  const canAlert = useCan('alerts:write')
  const range = useTimeRange('24h', '7d')
  const window = { from: iso(range.from), to: iso(range.to) }
  const path = `/v1/exceptions/${fingerprint}`
  const { data: d, error, isLoading } = useApi<ExceptionDetail>(path, window, { refetchInterval: 30_000 })
  const deploys = useDeployMarkers(range, [d?.service ?? ''], !!d)
  const missing = error instanceof ApiError && error.status === 404
  const closed = d?.status === 'resolved' || d?.status === 'ignored'
  const setStatus = (status: 'resolved' | 'ignored' | 'unresolved') =>
    api(`${path}/status`, {}, { method: 'PUT', body: { status } }).then(
      () => {
        toast.success(status === 'resolved' ? 'Resolved. It opens again if it comes back.' : status === 'ignored' ? 'Ignored' : 'Opened again')
        queryClient.invalidateQueries({ queryKey: [path] })
        queryClient.invalidateQueries({ queryKey: ['/v1/exceptions'] })
      },
      (e: Error) => toast.error(e.message),
    )

  // In how many of its traces it was thrown, and not passed on by a caller; nothing when it was never in a trace.
  const own = d?.related.find((r) => r.fingerprint === d.fingerprint)
  const others = d?.related.filter((r) => r.fingerprint !== d.fingerprint) ?? []
  const passedOn = !!own && own.first * 2 < own.traces && others.some((r) => r.first > 0)
  const trace = d && <StackTrace text={d.stacktrace} type={d.type} message={d.message} release={d.resource?.['service.version'] ?? ''}>{d.events > 1 && 'This is the latest one.'}</StackTrace>
  const sharing = others.length > 0 && <Sharing title={passedOn ? 'Where it begins' : 'Others in the same traces'} rows={others} of={own?.traces ?? 0} keep={keep} />

  return (
    <>
      <PageBar title={d?.type ?? 'Exception'} state={d && <Standing exception={d} />}>
        {d && canAlert && (
          <Button asChild variant="outline" size="sm">
            <Link to="/alerts" search={{ create: true, name: `${d.type} in ${d.service}`, query: { source: 'exceptions', measure: 'count', fingerprint: d.fingerprint } }}><BellRing /> New alert</Link>
          </Button>
        )}
        {d && canTriage && closed && <Button variant="outline" size="sm" onClick={() => setStatus('unresolved')}><RotateCcw /> Open again</Button>}
        {d && canTriage && !closed && (
          <>
            <Button variant="outline" size="sm" onClick={() => setStatus('ignored')}><EyeOff /> Ignore</Button>
            <Button size="sm" onClick={() => setStatus('resolved')}><CheckCheck /> Resolve</Button>
          </>
        )}
        <TimeRangePicker fallback="24h" max="7d" />
      </PageBar>
      <div className="page">
        {isLoading && <Loading rows={9} />}
        {missing ? (
          <Empty icon={<Bug />} title="No exception with this id">
            <p>It may be older than what is kept here, or belong to another project.</p>
            <Button asChild variant="outline" size="sm" className="mt-4"><Link to="/exceptions">All exceptions</Link></Button>
          </Empty>
        ) : (
          <ErrorBox error={error} />
        )}
        {d && (
          <>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
              <Said d={d} own={own} />
              {!passedOn && trace}
            </div>
            {passedOn && sharing}
            {passedOn && <Panel title="Where it surfaces">{trace}</Panel>}
            {d.events === 0 ? (
              <Empty slim title="It did not happen in this range">Choose a longer one to see when it did, where and to whom.</Empty>
            ) : (
              <>
                <Panel title="When it happened">
                  <TimeSeries bars quiet label={`Times in each ${roughly(d.interval_seconds * 1000)}`} times={d.series.map(([t]) => t)} height={190} markers={deploys} format={(v) => compact(v)} series={[{ label: 'times', color: 'var(--red)', values: d.series.map(([, n]) => n) }]} />
                </Panel>
                <ImpactPanel {...window} fingerprint={fingerprint} title="People it hit" note="in this range" />
                <Tags d={d} />
                {d.messages.length > 1 && (
                  <Panel title="How it is worded">
                    <DataTable
                      rows={d.messages}
                      rowKey={(m) => m.message}
                      columns={[
                        { key: 'message', header: 'Message', cell: (m) => <span className="block max-w-[80ch] truncate font-normal" title={m.message}>{m.message || 'no message'}</span> },
                        { key: 'share', header: 'Share', cell: (m) => <span className="flex items-center gap-3"><Meter value={m.n / Math.max(1, d.events)} className="w-28" /><span className="num">{percent(m.n / Math.max(1, d.events))}</span></span> },
                        { key: 'n', header: 'Times', cell: (m) => compact(m.n), sort: (m) => m.n, align: 'right' },
                      ]}
                    />
                  </Panel>
                )}
                <WatchPanel path={`/v1/replays/by-exception/${fingerprint}`} params={window} />
                {!passedOn && sharing}
                <Latest rows={d.recent} />
              </>
            )}
          </>
        )}
      </div>
    </>
  )
}

/** The last time in the range, or where it did not happen in it, the last time at all. */
const lastOf = (d: ExceptionDetail) => d.last_seen || d.at
const Fact = ({ children }: { children: ReactNode }) => <span className="num font-semibold text-foreground">{children}</span>
/** What it said, and under it how often, for how many, since when and where. */
function Said({ d, own }: { d: ExceptionDetail; own?: Related }) {
  const started = own && own.first / Math.max(1, own.traces)
  return (
    <div className="grid gap-3">
      <p className={cn('scrollbar-thin max-h-44 max-w-[72ch] overflow-y-auto font-semibold text-pretty whitespace-pre-line [overflow-wrap:anywhere]', d.message.length > 200 ? 'text-lg' : 'text-2xl tracking-[-0.025em]')}>{d.message || 'It came without a message'}</p>
      <p className="flex flex-wrap gap-x-7 gap-y-1.5 text-muted-foreground">
        <span><Fact>{compact(d.events)}</Fact> {d.events === 1 ? 'time' : 'times'}</span>
        {d.users > 0 && <span><Fact>{compact(d.users)}</Fact> {d.users === 1 ? 'person' : 'people'} saw it</span>}
        <span title={ago(d.first_seen)}>first at <Fact>{moment(d.first_seen)}</Fact></span>
        <span title={clock(lastOf(d))}>last seen <Fact>{ago(lastOf(d))}</Fact></span>
        {started === undefined ? (
          <span>{d.source === 'page' ? 'in the browser, in' : d.source === 'log' ? 'in the logs of' : 'in'} <Fact>{d.service}</Fact></span>
        ) : (
          <span title={`Thrown there in ${own!.first} of ${own!.traces} traces`}>{started < 0.5 ? 'passed on by' : 'started in'} <Fact>{d.service}</Fact>{started >= 0.5 && started < 1 && ` in ${percent(started)} of its traces`}</span>
        )}
        {d.status === 'regressed' && d.status_changed_at && <span className="text-error">resolved {ago(d.status_changed_at)}, then seen again</span>}
      </p>
    </div>
  )
}

/** New, and with which version it came; back after it was solved; or for how long it has been open. */
function Standing({ exception: d }: { exception: ExceptionDetail }) {
  const first = Date.parse(d.first_seen)
  // It came with a version when that was deployed in the hour before.
  const before = useApi<{ deployments: Deployment[] }>(isNew(d) ? '/v1/deployments' : null, { service: d.service, from: iso(first - 3_600_000), to: d.first_seen }, { staleTime: 5 * 60_000 })
  const came = [...(before.data?.deployments ?? [])].sort((a, b) => b.at.localeCompare(a.at))[0]
  if (d.status === 'regressed') return <State tone="red">Came back</State>
  if (d.status === 'resolved') return <State tone="green">Resolved{d.status_changed_at && ` ${ago(d.status_changed_at)}`}</State>
  if (d.status === 'ignored') return <State tone="grey">Ignored</State>
  if (isNew(d)) return <State tone="red">New{came && ` in ${came.version}`}</State>
  return <State tone="amber">Open for {roughly(Date.now() - first)}</State>
}

type Related = ExceptionDetail['related'][number]
/** The exceptions that share its traces, those that began them first. */
function Sharing({ title, rows, of, keep }: { title: string; rows: Related[]; of: number; keep: TimeSearch }) {
  const navigate = useNavigate()
  const to = (r: Related) => ({ to: '/exceptions/$fingerprint', params: { fingerprint: r.fingerprint }, search: keep }) as const
  const began = rows.some((r) => r.first)
  return (
    <Panel title={title}>
      <DataTable
        rows={rows}
        rowKey={(r) => r.fingerprint}
        onRowClick={(r) => navigate(to(r))}
        columns={[
          { key: 'type', header: 'Exception', cell: (r) => <Link {...to(r)} tabIndex={-1} onClick={(e) => e.stopPropagation()} className="block max-w-[32ch] truncate font-semibold">{r.type}</Link>, sort: (r) => r.type },
          { key: 'service', header: 'Where', cell: (r) => <>{r.service} <code className="pl-2 font-mono text-xs">{r.culprit.replace(/^at /, '')}</code></>, sort: (r) => r.service },
          {
            key: 'first',
            header: began ? 'It began there' : 'In its traces',
            cell: (r) => {
              const n = began ? r.first : r.traces
              return <span className="flex items-center gap-3"><Meter value={n / Math.max(1, of)} tone={began ? 'red' : undefined} className="w-32" /><span className="num">{n ? `${compact(n)} of ${compact(of)} traces` : 'passed on'}</span></span>
            },
            sort: (r) => (began ? r.first : r.traces),
          },
        ]}
      />
    </Panel>
  )
}

const TAGS = { service: 'Service', operation: 'Operation', 'http.route': 'Route', 'service.version': 'Version', browser: 'Browser', environment: 'Environment', host: 'Host' }
/** What its occurrences have in common, and what they do not. */
function Tags({ d }: { d: ExceptionDetail }) {
  const values = (key: string) => d.dimensions[key] ?? []
  // The operation often says the route already: "POST /charge" on /charge.
  const said = values('http.route').every((r) => values('operation').some((o) => o.value.endsWith(r.value)))
  const all = Object.entries(TAGS).filter(([key]) => values(key).length && !(key === 'http.route' && said))
  const always = all.filter(([key]) => values(key)[0]!.n >= d.events)
  if (!all.length) return null
  return (
    <Panel title="Where it happens" bodyClassName="grid gap-6">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-x-12 gap-y-7 empty:hidden">
        {all.filter((t) => !always.includes(t)).map(([key, label]) => (
          <div key={key} className="min-w-0">
            <h3 className="pb-1.5 text-sm font-semibold">{label}</h3>
            {values(key).map((v) => (
              <div key={v.value} className="grid h-8 grid-cols-[minmax(0,1fr)_7rem_3rem] items-center gap-3">
                <span className="truncate" title={v.value}>{v.value}</span>
                <Meter value={v.n / Math.max(1, d.events)} />
                <span className="num text-right text-sm text-muted-foreground">{percent(v.n / Math.max(1, d.events))}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      {always.length > 0 && (
        <p className="flex flex-wrap gap-x-7 gap-y-1.5 text-muted-foreground">
          <span>The same every time</span>
          {always.map(([key, label]) => <span key={key}>{label.toLowerCase()} <span className="font-medium text-foreground">{values(key)[0]!.value}</span></span>)}
        </p>
      )}
    </Panel>
  )
}

type Occurrence = ExceptionDetail['recent'][number]
/** A longer list is folded to its first few. */
const FEW = 10
/** The last times it happened, each with the trace, the replay or the logs that show it. What is the same in all is not repeated. */
function Latest({ rows }: { rows: Occurrence[] }) {
  const navigate = useNavigate()
  const [whole, setWhole] = useState(false)
  const foldable = rows.length > FEW + 2
  const differs = (get: (r: Occurrence) => string) => new Set(rows.map(get)).size > 1
  const wayTo = (r: Occurrence) => {
    const at = Date.parse(r.at)
    if (r.source === 'span' && r.trace_id) return { words: 'Trace', to: '/traces/$traceId', params: { traceId: r.trace_id }, search: { span: r.span_id } }
    if (r.source === 'page') return { words: 'Replay', to: '/replays/$id', params: { id: r.session_id }, search: { at: r.at } }
    return { words: 'Logs', to: '/logs', params: {}, search: { service: [r.service], level: ['error', 'fatal'], from: iso(at - 60_000), to: iso(at + 60_000) } }
  }
  return (
    <Panel title={rows.length === 50 ? 'The latest 50 times' : 'Each time it happened'}>
      <DataTable
        rows={foldable && !whole ? rows.slice(0, FEW) : rows}
        rowKey={(r) => `${r.at}${r.span_id}`}
        onRowClick={(r) => navigate(wayTo(r) as never)}
        columns={[
          { key: 'at', header: 'When', cell: (r) => <span className="num">{clock(r.at)}</span> },
          ...(differs((r) => r.service) ? [{ key: 'service', header: 'Service', cell: (r: Occurrence) => r.service }] : []),
          ...(rows.some((r) => r.operation) ? [{ key: 'operation', header: 'Doing', cell: (r: Occurrence) => <span className="block max-w-[36ch] truncate" title={r.operation}>{r.operation}</span> }] : []),
          ...(differs((r) => r.message) ? [{ key: 'message', header: 'Message', cell: (r: Occurrence) => <span className="block max-w-[52ch] truncate" title={r.message}>{r.message}</span> }] : []),
          { key: 'user', header: 'Who', cell: (r) => r.user || 'not named' },
          {
            key: 'open',
            header: '',
            align: 'right',
            cell: (r) => {
              const { words, to, params, search } = wayTo(r)
              return <Button asChild variant="link" size="sm"><Link to={to} params={params as never} search={search as never} onClick={(e) => e.stopPropagation()}>{words}</Link></Button>
            },
          },
        ]}
      />
      {foldable && <Button variant="ghost" size="sm" className="mt-1 -ml-3.5 text-muted-foreground" onClick={() => setWhole(!whole)}>{whole ? 'Show fewer' : `Show all ${rows.length}`}</Button>}
    </Panel>
  )
}
