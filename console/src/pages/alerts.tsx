import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { ArrowLeft, BellOff, BellRing, Check, MoreHorizontal, Pencil, Play, Plus, Power, Send, Trash2, X } from '@/components/icons'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { DataTable, Empty, ErrorBox, Loading, Panel, Segmented } from '@/components/kit'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ImpactPanel } from '@/components/impact'
import { Transfer } from '@/components/transfer'
import { everyText, RepeatFields, repeatBody, type RepeatValue } from '@/components/repeat-fields'
import { ChangeList } from '@/components/history'
import { asJudged, MetricView, queryLabel } from '@/components/metric-chart'
import { Field, isReady, QueryEditor, START } from '@/components/query-fields'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
  type AlertChannel,
  type AlertCondition,
  type AlertEvent,
  type AlertResult,
  type AlertRule,
  type AlertSpec,
  type AlertState,
  api,
  isShare,
  type MetricInfo,
  type PanelQuery,
  useApi,
} from '@/lib/api'
import { useCan } from '@/lib/session'
import { ago, clock, metricFormat } from '@/lib/format'
import { cn } from '@/lib/utils'

const STATE: Record<AlertResult['state'] | 'disabled', { label: string; className: string }> = {
  firing: { label: 'Firing', className: 'bg-error/15 text-error' },
  nodata: { label: 'No data', className: 'bg-secondary text-muted-foreground' },
  ok: { label: 'OK', className: 'bg-ok/15 text-ok' },
  disabled: { label: 'Off', className: 'bg-secondary text-faint' },
}
function StatePill({ state }: { state: keyof typeof STATE }) {
  const s = STATE[state]
  return <span className={cn('inline-flex h-5 shrink-0 items-center rounded-[3px] px-1.5 text-[11px] font-medium', s.className)}>{s.label}</span>
}
const stateOf = (r: AlertRule): keyof typeof STATE => (!r.enabled ? 'disabled' : (r.state?.state ?? 'ok'))

/** What a rule watches, in a line: "p95(http.server.request.duration)", "p95 latency · checkout". */
const describeQuery = (q: PanelQuery) => (q.source === 'metrics' ? (q.agg ? `${q.agg}(${q.metric})` : q.metric) : queryLabel(q))

/** Units of trace and log measures, as their series endpoints report them. */
const TRACE_UNITS: Record<string, string> = { rate: '{request}/s', errors: '{error}/s', error_rate: '1' }
/** How to print a rule's values (thresholds, breaches), from its query and, for a metric, its unit. */
function formatOf(q: PanelQuery, metricUnit?: string) {
  if (q.source === 'metrics') return metricFormat(metricUnit ?? '', q.agg ?? '')
  if (q.source === 'traces') return metricFormat(TRACE_UNITS[q.measure] ?? 'ms', q.measure)
  if (q.source === 'exceptions') return metricFormat(q.measure === 'rate' ? '{exception}/s' : '{exception}', q.measure)
  if (q.source === 'vitals') return metricFormat(q.stat === 'poor_share' || q.metric === 'CLS' ? '1' : 'ms', q.stat ?? 'p75')
  if (q.source === 'uptime') return metricFormat(q.measure === 'failed_share' || q.measure === 'cls' ? '1' : 'ms', q.stat ?? 'avg')
  if (q.source === 'replays') return isShare(q) ? metricFormat('1', 'share') : metricFormat('', 'count')
  if (q.source === 'profiles') return metricFormat(q.function && q.measure !== 'value' ? '1' : /space|bytes/.test(q.type ?? '') ? 'By' : '', '')
  return metricFormat(q.measure === 'rate' ? '{log}/s' : '{log}', q.measure)
}

/** "above 0.5 · last over 5m", in words a person would use. A share is of the whole window: there is nothing to average. */
export function conditionText(c: AlertCondition, format: (v: number) => string = String, share = false) {
  if (c.type === 'new') return `a new exception · within ${c.window_minutes}m`
  if (c.type === 'regression') return `a resolved exception again · within ${c.window_minutes}m`
  if (c.type === 'deploy') return `a deploy made it worse · within ${c.window_minutes}m`
  const over = `${share ? '' : `${c.reduce} `}over ${c.window_minutes}m`
  return c.type === 'threshold'
    ? `${c.op} ${format(c.threshold)} · ${over}`
    : `${c.direction === 'both' ? 'unusual' : `unusually ${c.direction === 'above' ? 'high' : 'low'}`} (${c.sensitivity}σ vs ${c.baseline_hours}h) · ${over}`
}

/** One-click rules worth having on any project, from what every OpenTelemetry app sends. */
const STARTERS = [
  {
    name: 'A service is failing',
    description: 'Any service with more than 5% of its requests failing over 5 minutes.',
    query: { source: 'traces', measure: 'error_rate', group_by: 'service' },
    condition: { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 0.05 },
  },
  {
    name: 'A service is slow',
    description: 'Any service whose p95 latency is over 1 second for 5 minutes.',
    query: { source: 'traces', measure: 'p95', group_by: 'service' },
    condition: { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 1000 },
  },
  {
    name: 'A deploy made things worse',
    description: 'Any service whose error rate or p95 got clearly worse in the half hour after a deploy.',
    query: { source: 'traces', measure: 'error_rate' },
    condition: { type: 'deploy', window_minutes: 60 },
  },
  {
    name: 'A new kind of exception',
    description: 'An exception never seen before in this project.',
    query: { source: 'exceptions', measure: 'count' },
    condition: { type: 'new', window_minutes: 15 },
  },
  {
    name: 'Error logs spike',
    description: 'Error and fatal logs well above the six hours before.',
    query: { source: 'logs', measure: 'count', level: ['error', 'fatal'] },
    condition: { type: 'anomaly', reduce: 'sum', window_minutes: 10, direction: 'above', sensitivity: 3, baseline_hours: 6 },
  },
].map((r) => ({ ...r, channels: [] }))

export function AlertsPage() {
  const search = useSearch({ from: '/alerts' })
  const navigate = useNavigate({ from: '/alerts' })
  const list = useApi<{ rules: AlertRule[] }>('/v1/alerts', {}, { refetchInterval: 15_000 })
  const events = useApi<{ events: AlertEvent[] }>('/v1/alerts/events', { limit: 50 }, { refetchInterval: 15_000 })
  const names = new Map((list.data?.rules ?? []).map((r) => [r.id, r.name]))
  const canEdit = useCan('alerts:write')
  const queryClient = useQueryClient()
  const creating = canEdit && search.create ? draftFrom(search) : null
  const close = () => navigate({ search: {}, replace: true })

  return (
    <>
      <PageBar title="Alerts">
        {canEdit && <Transfer path="/v1/alerts" file="alert-rules" what="rule" onImported={() => queryClient.invalidateQueries({ queryKey: ['/v1/alerts'] })} />}
        {canEdit && (
          <Button size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => navigate({ search: { create: true } })}>
            <Plus className="size-3.5" /> New alert rule
          </Button>
        )}
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={list.error} />
        <Panel bodyClassName="p-1">
          {list.isLoading ? (
            <Loading />
          ) : (
            <DataTable
              rows={list.data?.rules ?? []}
              rowKey={(r) => r.id}
              onRowClick={(r) => navigate({ to: '/alerts/$id', params: { id: r.id } })}
              empty={
                <Empty icon={<BellRing className="size-5" />} title="No alert rules">
                  <span className="flex flex-col items-center gap-3">
                    Alert on metrics, traces, logs or exceptions: a threshold, a value unusual for the hours before it, or a new or returning exception. Notifications go by email, Slack or webhook.
                    <span className="flex flex-wrap justify-center gap-2">
                      {canEdit && STARTERS.map((r) => (
                        <Button
                          key={r.name}
                          variant="outline"
                          size="sm"
                          className="h-7 rounded-md text-[12px]"
                          title={r.description}
                          onClick={() =>
                            api<{ id: string }>('/v1/alerts', {}, { method: 'POST', body: r }).then(
                              ({ id }) => navigate({ to: '/alerts/$id', params: { id } }),
                              (e: Error) => toast.error(e.message),
                            )
                          }
                        >
                          <Plus className="size-3.5" /> {r.name}
                        </Button>
                      ))}
                    </span>
                    <span className="text-[11.5px] text-faint">Each starts with no channel: open it and add where to be told.</span>
                  </span>
                </Empty>
              }
              columns={[
                { key: 'state', header: 'State', cell: (r) => <StatePill state={stateOf(r)} />, sort: (r) => ['firing', 'nodata', 'ok', 'disabled'].indexOf(stateOf(r)) },
                {
                  key: 'name',
                  header: 'Rule',
                  cell: (r) => (
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      {r.name}
                      {r.severity === 'critical' && <SeverityTag severity="critical" />}
                      {r.state?.state === 'firing' && r.state.acked_at && <span className="text-[11px] font-normal text-muted-foreground">acknowledged</span>}
                      {r.silenced_until && <BellOff className="size-3.5 text-faint" aria-label={`silenced until ${clock(r.silenced_until)}`} />}
                      {r.window && <span className="inline-flex items-center gap-1 text-[11px] font-normal text-faint" title={`Silenced until ${clock(r.window.ends_at)}`}><BellOff className="size-3.5" />{r.window.reason}</span>}
                    </span>
                  ),
                  sort: (r) => r.name.toLowerCase() },
                { key: 'query', header: 'Watches', cell: (r) => <span className="num text-muted-foreground">{describeQuery(r.query)}</span> },
                { key: 'condition', header: 'Condition', cell: (r) => <span className="text-muted-foreground">{conditionText(r.condition, (v) => formatOf(r.query)(v), isShare(r.query))}</span> },
                { key: 'since', header: 'Since', align: 'right', cell: (r) => <span className="text-muted-foreground">{r.enabled && r.state ? ago(r.state.since) : '–'}</span>, sort: (r) => r.state?.since ?? '' },
              ]}
            />
          )}
        </Panel>
        <SilenceWindows canEdit={canEdit} />
        <Panel title="Recent activity" bodyClassName="p-1">
          <EventList events={events.data?.events ?? []} names={names} />
        </Panel>
      </div>
      {creating && <RuleEditor initial={creating} onClose={close} onSaved={(r) => navigate({ to: '/alerts/$id', params: { id: r.id } })} />}
    </>
  )
}

export function AlertPage() {
  const { id } = useParams({ from: '/alerts/$id' })
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const range = useTimeRange('6h')
  const canEdit = useCan('alerts:write')
  const path = `/v1/alerts/${id}`
  const rule = useApi<AlertRule & { events: AlertEvent[] }>(path, {}, { refetchInterval: 15_000 })
  const catalog = useApi<{ metrics: MetricInfo[] }>('/v1/metrics')
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const r = rule.data
  if (!r) return rule.error ? <div className="p-4"><ErrorBox error={rule.error} /></div> : <Loading />

  const q = r.query
  const format = formatOf(q, q.source === 'metrics' ? catalog.data?.metrics.find((m) => m.metric === q.metric)?.unit : undefined)
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: [path] })
    queryClient.invalidateQueries({ queryKey: ['/v1/alerts'] })
  }
  const { id: _, state: __, silenced_until: ___, ...spec } = r
  const ack = () => api(`${path}/ack`, {}, { method: 'PUT' }).then(() => { toast.success('Acknowledged: escalation stopped'); refresh() }, (e: Error) => toast.error(e.message))
  const silence = (minutes: number | null) =>
    api(`${path}/silence`, {}, minutes === null ? { method: 'DELETE' } : { method: 'PUT', body: { minutes } }).then(refresh, (e: Error) => toast.error(e.message))
  const toggle = () =>
    api(path, {}, { method: 'PUT', body: { ...spec, events: undefined, enabled: !r.enabled } }).then(refresh, (e: Error) => toast.error(e.message))
  const sendTest = async () => {
    if (!r.channels.length) return toast.error('Add a channel first: email, Slack or a webhook')
    const { channels } = await api<{ channels: { type: string; ok: boolean; status?: number; error?: string }[] }>(`${path}/test`, {}, { method: 'POST' })
    for (const c of channels) c.ok ? toast.success(`Test sent to ${c.type}`) : toast.error(`${c.type}: ${c.error ?? `refused with ${c.status}`}`)
  }
  const remove = async () => {
    await api(path, {}, { method: 'DELETE' }).catch((e: Error) => toast.error(e.message))
    queryClient.invalidateQueries({ queryKey: ['/v1/alerts'] })
    navigate({ to: '/alerts', search: {} })
  }

  return (
    <>
      <PageBar
        back={
          <Link to="/alerts" search={{}} aria-label="All alerts" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={
          <span className="flex items-center gap-2">
            <StatePill state={stateOf(r)} />
            {r.name}
          </span>
        }
      >
        {canEdit && r.state?.state === 'firing' && !r.state.acked_at && (
          <Button size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={ack} title="Stops escalation to the next person on call">
            <Check className="size-3.5" /> Acknowledge
          </Button>
        )}
        {!canEdit ? null : r.silenced_until ? (
          <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => silence(null)} title="Notify again from now on">
            <BellOff className="size-3.5" /> Silenced until {clock(r.silenced_until)} · Unmute
          </Button>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]">
                <BellOff className="size-3.5" /> Silence
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {(
                [
                  [60, '1 hour'],
                  [240, '4 hours'],
                  [1440, '1 day'],
                  [10_080, '1 week'],
                ] as const
              ).map(([m, label]) => (
                <DropdownMenuItem key={m} className="text-[12.5px]" onSelect={() => silence(m)}>
                  For {label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <div className="px-2 py-1 text-[11px] text-faint">Still evaluated and recorded; notifies when the silence ends if it is still firing.</div>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {canEdit && (
          <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setEditing(true)}>
            <Pencil className="size-3.5" /> Edit
          </Button>
        )}
        {canEdit && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" className="size-7 rounded-md" aria-label="Rule actions">
              <MoreHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem className="text-[12.5px]" onSelect={() => sendTest().catch((e: Error) => toast.error(e.message))}><Send /> Send test notification</DropdownMenuItem>
            <DropdownMenuItem className="text-[12.5px]" onSelect={toggle}><Power /> {r.enabled ? 'Turn off' : 'Turn on'}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" className="text-[12.5px]" onSelect={() => setDeleting(true)}><Trash2 /> Delete rule</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        )}
        <TimeRangePicker fallback="6h" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <Panel bodyClassName="grid gap-2 p-3 text-[12.5px] sm:grid-cols-[120px_1fr]">
          <Fact label="Now">{r.enabled ? (r.state?.message ?? 'Waiting for the first evaluation') : 'Turned off: not evaluated, never notifies'}</Fact>
          {r.enabled && r.state && <Fact label="Since">{`${clock(r.state.since)} (${ago(r.state.since)}), checked ${ago(r.state.evaluated_at)}`}</Fact>}
          <Fact label="Query"><span className="num">{describeQuery(q)}{[q.group_by ?? []].flat().length ? ` by ${[q.group_by].flat().join(', ')}` : ''}{'where' in q && q.where?.length ? ` where ${q.where.join(', ')}` : ''}</span></Fact>
          <Fact label="Condition">{conditionText(r.condition, (v) => format(v), isShare(r.query))}</Fact>
          <Fact label="Severity"><SeverityTag severity={r.severity ?? 'warning'} /></Fact>
          {r.state?.state === 'firing' && (
            <Fact label="Response">
              {r.state.acked_at ? `Acknowledged ${ago(r.state.acked_at)}` : 'Not acknowledged yet'}
              {r.state.escalated ? ' · escalated to the next person on call' : ''}
            </Fact>
          )}
          {r.silenced_until && <Fact label="Silenced">{`until ${clock(r.silenced_until)} (notifications held back; evaluation goes on)`}</Fact>}
          {r.window && <Fact label="Silence window">{`${r.window.reason}, until ${clock(r.window.ends_at)} (planned on the Alerts page; notifications held back, evaluation goes on)`}</Fact>}
          <Fact label="Notifies">{r.channels.length ? r.channels.map(channelLabel).join(', ') : <span className="text-faint">nobody: add a channel to be told</span>}</Fact>
        </Panel>
        {r.state?.state === 'firing' && (
          <Panel title="Breaching now" bodyClassName="p-1">
            <DataTable
              rows={r.state.breaches}
              rowKey={(b) => JSON.stringify(b.labels)}
              columns={[
                { key: 'series', header: 'Series', cell: (b) => <span className="num">{Object.entries(b.labels).map(([k, v]) => `${k}=${v}`).join(', ') || 'all'}</span> },
                { key: 'value', header: 'Value', align: 'right', cell: (b) => <span className="text-error">{format(b.value)}</span>, sort: (b) => b.value },
                ...(r.condition.type === 'anomaly' ? [{ key: 'normal', header: 'Normal', align: 'right' as const, cell: (b: AlertState['breaches'][number]) => format(b.expected) }] : []),
                ...(r.state.breaches.some((b) => b.replay)
                  ? [{
                      key: 'watch',
                      header: '',
                      width: '90px',
                      cell: (b: AlertState['breaches'][number]) => b.replay && (
                        <Link to="/replays/$id" params={{ id: b.replay.session_id }} search={{ at: b.replay.at }} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] text-muted-foreground hover:text-foreground">
                          <Play className="size-3" /> Watch
                        </Link>
                      ),
                    }]
                  : []),
              ]}
            />
          </Panel>
        )}
        {(() => {
          const incident = incidentOf(r)
          // Who was affected is told from failed requests, which rage and dead clicks and page errors are not: their replays tell it.
          if (!incident || r.query.source === 'replays') return null
          const q = r.query as { service?: string[]; fingerprint?: string; source: string }
          const services = q.service?.length ? q.service : [...new Set((r.state?.breaches ?? []).map((b) => b.labels.service).filter((s): s is string => !!s))]
          return (
            <ImpactPanel
              from={incident.from}
              to={incident.to}
              services={services}
              fingerprint={q.source === 'exceptions' ? q.fingerprint : undefined}
              note={`${incident.label}${services.length ? ` · failed requests to ${services.join(', ')}` : ''}`}
            />
          )
        })()}
        <Panel title="The query" bodyClassName="p-3">
          <MetricView query={asJudged(r.query, r.condition)} range={range} height={220} threshold={r.condition.type === 'threshold' ? r.condition.threshold : undefined} />
        </Panel>
        <Panel title="History" bodyClassName="p-1">
          <EventList events={r.events} />
        </Panel>
        {canEdit && (
          <Panel title="Changes to the rule" bodyClassName="px-4 py-1">
            <ChangeList id={r.id} limit={10} showName={false} />
          </Panel>
        )}
      </div>
      {editing && <RuleEditor initial={spec} id={r.id} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh() }} />}
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {r.name}?</DialogTitle>
            <DialogDescription>The rule stops being evaluated and its history is no longer shown.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeleting(false)}>Cancel</Button>
            <Button variant="destructive" size="sm" onClick={remove}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className="text-faint">{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </>
  )
}

function EventList({ events, names }: { events: AlertEvent[]; names?: Map<string, string> }) {
  return (
    <DataTable
      rows={events}
      rowKey={(e) => `${e.rule_id}${e.at}`}
      empty={<Empty title="Nothing yet">Rules record here when they start firing, resolve, or lose their data.</Empty>}
      columns={[
        { key: 'at', header: 'When', cell: (e) => <span className="num text-muted-foreground">{clock(e.at)}</span> },
        { key: 'state', header: 'State', cell: (e) => <StatePill state={e.state} /> },
        ...(names
          ? [{ key: 'rule', header: 'Rule', cell: (e: AlertEvent) => (e.rule_id && names.has(e.rule_id) ? <Link to="/alerts/$id" params={{ id: e.rule_id }} className="hover:underline">{names.get(e.rule_id)}</Link> : <span className="text-faint">deleted rule</span>) }]
          : []),
        { key: 'message', header: 'Detail', cell: (e) => <span className="text-muted-foreground">{e.message}</span> },
      ]}
    />
  )
}

type Draft = Omit<AlertSpec, 'description'> & { description?: string }
const THRESHOLD: Extract<AlertCondition, { type: 'threshold' }> = { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 0 }
const ANOMALY: Extract<AlertCondition, { type: 'anomaly' }> = { type: 'anomaly', reduce: 'avg', window_minutes: 10, direction: 'both', sensitivity: 3, baseline_hours: 6 }
/** What switching an alert's source starts from: the common case for each. */
const ALERT_START: Record<PanelQuery['source'], PanelQuery> = {
  ...START,
  traces: { source: 'traces', measure: 'p95', group_by: 'service' },
  logs: { source: 'logs', measure: 'count', level: ['error'] },
  exceptions: { source: 'exceptions', measure: 'count', origin: true },
  replays: { source: 'replays', measure: 'clicks', kind: 'rage' },
}
function draftFrom(s: { query?: PanelQuery; name?: string; deploy?: boolean; metric?: string; agg?: string; group_by?: string[]; where?: string[] }): Draft {
  const query: PanelQuery = s.query ?? { source: 'metrics', metric: s.metric ?? '', agg: s.agg, group_by: s.group_by, where: s.where }
  // Counting logs: the total in the window is what people mean by "more than 10 errors".
  const condition: AlertCondition = s.deploy && query.source === 'traces' ? { type: 'deploy', window_minutes: 60 } : startCondition(query)
  return { name: s.name ?? (query.source === 'metrics' && query.metric ? `${query.metric} alert` : ''), enabled: true, severity: 'warning', query, condition, channels: [] }
}

/** The condition a source starts with: a new exception for exceptions, else a threshold, summed for counts. */
function startCondition(q: PanelQuery, window_minutes = 5): AlertCondition {
  // One group: whenever it happens. Otherwise: whenever a new kind of exception appears.
  if (q.source === 'exceptions') return q.fingerprint ? { ...THRESHOLD, window_minutes, reduce: 'sum', threshold: 0 } : { type: 'new', window_minutes }
  // A function's share: a quarter of the whole, held for ten minutes, is a start most services want to hear about.
  if (q.source === 'profiles' && q.function && q.measure !== 'value') return { ...THRESHOLD, window_minutes: 10, reduce: 'avg', threshold: 0.25 }
  // Of an hour's visits, more than one in a hundred met an error.
  if (isShare(q)) return { ...THRESHOLD, window_minutes: 60, op: 'below', threshold: 0.99 }
  // Few and far between next to requests: five in a quarter of an hour is worth a look.
  if (q.source === 'replays') return { ...THRESHOLD, window_minutes: 15, reduce: 'sum', threshold: 5 }
  return { ...THRESHOLD, window_minutes, reduce: q.source === 'logs' && q.measure === 'count' ? 'sum' : 'avg' }
}

/** What the threshold is measured in, for its label. */
function thresholdUnit(q: PanelQuery, metricUnit: string | undefined, reduce?: string) {
  // UCUM annotations name what is counted: {connection} -> connections.
  if (q.source === 'metrics') return metricUnit?.replace(/^\{(.+)\}$/, '$1s')
  if (q.source === 'traces') return q.measure === 'error_rate' ? 'a fraction: 0.05 is 5%' : q.measure.startsWith('p') ? 'ms' : 'per second'
  if (q.source === 'profiles') return q.function && q.measure !== 'value' ? 'a fraction of the whole: 0.2 is 20%' : 'per bucket, in the profile’s unit (CPU time in ms)'
  if (q.source === 'vitals') return q.stat === 'poor_share' ? 'a fraction of visits: 0.25 is 25%' : q.metric === 'CLS' ? 'a score: 0.1 is good' : 'ms'
  if (q.source === 'uptime') return q.measure === 'failed_share' ? 'a fraction of checks: 0.1 is 10%' : q.measure === 'cls' ? 'a score: 0.1 is good' : 'ms'
  if (isShare(q)) return 'a fraction: 0.99 is 99%'
  if (q.measure === 'rate') return 'per second'
  const what = q.source === 'logs' ? 'logs' : q.source === 'replays' ? (q.measure === 'sessions' ? 'sessions' : 'clicks') : 'exceptions'
  return reduce === 'sum' ? `${what} in the window` : `${what} per bucket`
}

function RuleEditor({ initial, id, onClose, onSaved }: { initial: Draft; id?: string; onClose: () => void; onSaved: (r: AlertRule) => void }) {
  const [d, setD] = useState<Draft>(initial)
  const range = useTimeRange('6h')
  const catalog = useApi<{ metrics: MetricInfo[] }>('/v1/metrics')
  // Says whether this server can send email.
  const rules = useApi<{ email: boolean }>('/v1/alerts')
  const q = d.query
  const metricUnit = q.source === 'metrics' ? catalog.data?.metrics.find((m) => m.metric === q.metric)?.unit : undefined
  const ready = isReady(q)
  const spec = { ...d, name: d.name || 'preview' }
  // What the rule would say right now, refreshed as it is edited.
  const preview = useQuery({
    queryKey: ['alert-preview', spec],
    queryFn: () => api<AlertResult>('/v1/alerts/preview', {}, { method: 'POST', body: spec }),
    enabled: ready,
    retry: false,
  })
  const [saving, setSaving] = useState(false)
  const setQuery = (query: PanelQuery) =>
    setD((x) => ({
      ...x,
      query,
      // A new source, or a share in place of a count, starts with the condition that suits it.
      condition: query.source === x.query.source && isShare(query) === isShare(x.query) ? x.condition : startCondition(query, x.condition.window_minutes),
    }))
  const setCond = (c: object) => setD((x) => ({ ...x, condition: { ...x.condition, ...c } as AlertCondition }))
  const c = d.condition
  const save = async () => {
    setSaving(true)
    try {
      const saved = await api<AlertRule>(id ? `/v1/alerts/${id}` : '/v1/alerts', {}, { method: id ? 'PUT' : 'POST', body: d })
      toast.success(id ? 'Rule saved' : 'Rule created: checked every minute')
      onSaved(saved)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const num = (label: string, value: number, set: (v: number) => void, props: { min?: number; max?: number; step?: number } = {}) => (
    <Field label={label}>
      <Input type="number" inputMode="decimal" value={Number.isFinite(value) ? value : ''} onChange={(e) => set(e.target.valueAsNumber)} className="num h-8 w-28 rounded-md text-[12.5px]" {...props} />
    </Field>
  )
  const groups = [q.group_by ?? []].flat()
  const unit = thresholdUnit(q, metricUnit, 'reduce' in c ? c.reduce : undefined)

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{id ? 'Edit alert rule' : 'New alert rule'}</DialogTitle>
          <DialogDescription>On a metric, requests and latency from traces, a count of logs, exceptions, web vitals, profiles, uptime results, rage and dead clicks, or the share of visits free of errors. Checked every minute; notifies when it starts firing and when it resolves.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Name">
            <Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Checkout latency too high" className="h-8 rounded-md text-[12.5px]" maxLength={200} />
          </Field>
          <QueryEditor query={q} range={range} onChange={setQuery} start={ALERT_START} />
          {groups.length > 0 && <p className="-mt-2 text-[11.5px] text-faint">Each {groups.join(' and ')} is judged on its own; the rule fires if any of them breaches.</p>}

          <div className="grid gap-3 rounded-md border p-3">
            <Segmented
              label="Condition"
              value={c.type}
              onChange={(t) =>
                setD({
                  ...d,
                  condition:
                    t === 'threshold'
                      ? isShare(q) ? startCondition(q) : { ...THRESHOLD, reduce: 'reduce' in c ? c.reduce : 'sum' }
                      : t === 'anomaly'
                        ? { ...ANOMALY, reduce: 'reduce' in c ? c.reduce : 'avg' }
                        : { type: t, window_minutes: c.window_minutes },
                })
              }
              options={[
                { value: 'threshold', label: 'Threshold' },
                { value: 'anomaly', label: 'Anomaly' },
                ...(q.source === 'exceptions'
                  ? [
                      { value: 'new' as const, label: 'New exception' },
                      { value: 'regression' as const, label: 'Regression' },
                    ]
                  : []),
                ...(q.source === 'traces' ? [{ value: 'deploy' as const, label: 'Deploy made it worse' }] : []),
              ]}
            />
            <div className="flex flex-wrap items-end gap-3">
              {(c.type === 'threshold' || c.type === 'anomaly') && !isShare(q) && (
                <Field label="Take the">
                  <Segmented label="Reduce" value={c.reduce} onChange={(reduce) => setCond({ reduce })} options={(['avg', 'max', 'min', 'last', 'sum'] as const).map((v) => ({ value: v, label: v }))} />
                </Field>
              )}
              {num(c.type === 'new' || c.type === 'regression' || c.type === 'deploy' ? 'Within minutes' : 'Over minutes', c.window_minutes, (window_minutes) => setCond({ window_minutes }), { min: 1, max: c.type === 'anomaly' ? 120 : 1440 })}
              {c.type === 'threshold' && (
                <>
                  <Field label="Fire when">
                    <Segmented label="Direction" value={c.op} onChange={(op) => setCond({ op })} options={[{ value: 'above', label: 'above' }, { value: 'below', label: 'below' }]} />
                  </Field>
                  {num(unit ? `Threshold (${unit})` : 'Threshold', c.threshold, (threshold) => setCond({ threshold }), { step: 0.001 })}
                </>
              )}
              {c.type === 'anomaly' && (
                <>
                  <Field label="Fire when">
                    <Segmented label="Direction" value={c.direction} onChange={(direction) => setCond({ direction })} options={[{ value: 'both', label: 'unusual' }, { value: 'above', label: 'high' }, { value: 'below', label: 'low' }]} />
                  </Field>
                  {num('By σ', c.sensitivity, (sensitivity) => setCond({ sensitivity }), { min: 1, max: 10, step: 0.5 })}
                  {num('Against hours', c.baseline_hours, (baseline_hours) => setCond({ baseline_hours }), { min: 1, max: 24 })}
                </>
              )}
              {c.type === 'new' && <p className="pb-2 text-[12px] text-muted-foreground">Fires when an exception group never seen before appears, and again for each further one.</p>}
              {c.type === 'deploy' && (
                <p className="pb-2 text-[12px] text-muted-foreground">
                  Half an hour after each deploy{q.source === 'traces' && q.service?.length ? ` of ${q.service.join(', ')}` : ''}, fires if its error rate rose by at least half and a whole point, or its p95 by a quarter and 50 ms. The measure above only picks what the rule's chart shows.
                </p>
              )}
              {c.type === 'regression' && <p className="pb-2 text-[12px] text-muted-foreground">Fires when a group you marked resolved happens again.</p>}
            </div>
            <PreviewLine result={preview.data} error={preview.error} loading={preview.isFetching} />
            {c.type === 'threshold' && ready && <Replay spec={spec} />}
          </div>

          <Field label="Severity">
            <div className="flex flex-wrap items-center gap-3">
              <Segmented label="Severity" value={d.severity ?? 'warning'} onChange={(severity) => setD({ ...d, severity })} options={[{ value: 'critical', label: 'Critical' }, { value: 'warning', label: 'Warning' }, { value: 'info', label: 'Info' }]} />
              <span className="text-[11.5px] text-faint">On-call routes pick alerts by severity and service, and add whoever is on call.</span>
            </div>
          </Field>

          <Field label="Notify">
            <div className="grid gap-2">
              {d.channels.map((ch, i) => (
                <ChannelRow
                  key={i}
                  channel={ch}
                  email={!!rules.data?.email}
                  onChange={(c) => setD({ ...d, channels: d.channels.map((x, j) => (j === i ? c : x)) })}
                  onRemove={() => setD({ ...d, channels: d.channels.filter((_, j) => j !== i) })}
                />
              ))}
              {rules.data && !rules.data.email && <p className="text-[11.5px] text-faint">Email needs a mail server: set SMTP_URL on the query API.</p>}
              <div>
                <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setD({ ...d, channels: [...d.channels, rules.data?.email ? { type: 'email', to: [] } : { type: 'webhook', url: '' }] })}>
                  <Plus className="size-3.5" /> Add channel
                </Button>
              </div>
            </div>
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={saving || !d.name.trim() || !ready} onClick={save}>{id ? 'Save rule' : 'Create rule'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** One notification channel. Email addresses are typed as text and kept as a list. */
const CHANNELS: { value: AlertChannel['type']; label: string }[] = [
  { value: 'email', label: 'Email' },
  { value: 'slack', label: 'Slack' },
  { value: 'pagerduty', label: 'PagerDuty' },
  { value: 'opsgenie', label: 'Opsgenie' },
  { value: 'teams', label: 'Microsoft Teams' },
  { value: 'discord', label: 'Discord' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'webhook', label: 'Webhook' },
]
const URL_HINT: Record<'webhook' | 'slack' | 'teams' | 'discord', string> = {
  slack: 'https://hooks.slack.com/services/…',
  teams: 'Workflow URL: https://…logic.azure.com/workflows/…',
  discord: 'https://discord.com/api/webhooks/…',
  webhook: 'https://example.com/oriel-alerts',
}

/** A fresh channel of a kind, keeping a URL across the kinds that use one. */
function channelOf(type: AlertChannel['type'], from: AlertChannel): AlertChannel {
  switch (type) {
    case 'email':
      return { type, to: [] }
    case 'pagerduty':
      return { type, routing_key: '', region: 'us' }
    case 'opsgenie':
      return { type, api_key: '', region: 'us' }
    case 'telegram':
      return { type, bot_token: '', chat_id: '' }
    default:
      return { type, url: 'url' in from ? from.url : '' }
  }
}

/** Where a channel sends, as people recognise it: never its secret. */
export function channelLabel(c: AlertChannel) {
  const name = CHANNELS.find((k) => k.value === c.type)?.label ?? c.type
  if (c.type === 'email') return `Email ${c.to.join(', ')}`
  if (c.type === 'pagerduty') return `PagerDuty …${c.routing_key.slice(-4)}`
  if (c.type === 'opsgenie') return `Opsgenie …${c.api_key.slice(-4)}`
  if (c.type === 'telegram') return `Telegram ${c.chat_id}`
  try {
    return `${name} ${new URL(c.url).host}`
  } catch {
    return name
  }
}

export function ChannelRow({ channel: ch, email, onChange, onRemove }: { channel: AlertChannel; email: boolean; onChange: (c: AlertChannel) => void; onRemove: () => void }) {
  const [addresses, setAddresses] = useState(ch.type === 'email' ? ch.to.join(', ') : '')
  const types = CHANNELS.filter((t) => t.value !== 'email' || email || ch.type === 'email')
  const field = 'num h-8 min-w-0 flex-1 rounded-md text-[12px]'
  const region = (value: 'us' | 'eu', set: (r: 'us' | 'eu') => void) => (
    <Segmented label="Region" value={value} onChange={set} options={[{ value: 'us', label: 'US' }, { value: 'eu', label: 'EU' }]} />
  )
  return (
    <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
      <Select value={ch.type} onValueChange={(v) => onChange(channelOf(v as AlertChannel['type'], ch))}>
        <SelectTrigger size="sm" aria-label="Channel type" className="h-8 w-40 shrink-0 text-[12px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {types.map((t) => (
            <SelectItem key={t.value} value={t.value} className="text-[12.5px]">{t.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {ch.type === 'email' ? (
        <Input
          value={addresses}
          onChange={(e) => {
            setAddresses(e.target.value)
            onChange({ type: 'email', to: e.target.value.split(/[\s,;]+/).filter(Boolean) })
          }}
          placeholder="oncall@example.com, team@example.com"
          aria-label="Email addresses"
          className={field}
        />
      ) : ch.type === 'pagerduty' ? (
        <>
          <Input value={ch.routing_key} onChange={(e) => onChange({ ...ch, routing_key: e.target.value.trim() })} placeholder="Integration key (Events API v2), 32 characters" aria-label="PagerDuty integration key" className={field} autoComplete="off" spellCheck={false} />
          {region(ch.region, (r) => onChange({ ...ch, region: r }))}
        </>
      ) : ch.type === 'opsgenie' ? (
        <>
          <Input value={ch.api_key} onChange={(e) => onChange({ ...ch, api_key: e.target.value.trim() })} placeholder="API integration key" aria-label="Opsgenie API key" className={field} autoComplete="off" spellCheck={false} />
          {region(ch.region, (r) => onChange({ ...ch, region: r }))}
        </>
      ) : ch.type === 'telegram' ? (
        <>
          <Input value={ch.bot_token} onChange={(e) => onChange({ ...ch, bot_token: e.target.value.trim() })} placeholder="Bot token, 123456789:AA…" aria-label="Telegram bot token" className={field} autoComplete="off" spellCheck={false} />
          <Input value={ch.chat_id} onChange={(e) => onChange({ ...ch, chat_id: e.target.value.trim() })} placeholder="Chat id or @channel" aria-label="Telegram chat id" className="num h-8 w-40 rounded-md text-[12px]" />
        </>
      ) : (
        <Input value={ch.url} onChange={(e) => onChange({ type: ch.type, url: e.target.value })} placeholder={URL_HINT[ch.type]} aria-label={`${ch.type} URL`} className={field} />
      )}
      <Button variant="ghost" size="icon" className="size-8 shrink-0 rounded-md" aria-label="Remove channel" onClick={onRemove}>
        <X className="size-3.5" />
      </Button>
    </div>
  )
}

type Replayed = { days: number; firings: number; short: number; firing_share: number; spans: { from: number; to: number | null }[] }
const REPLAY_DAYS = 14

/**
 * The rule as written, replayed on the last two weeks: how often it would have fired, how long, and when. Run on
 * request (it reads two weeks of data); a change to the rule clears the result, which no longer describes it.
 */
function Replay({ spec }: { spec: object }) {
  const key = JSON.stringify(spec)
  const [result, setResult] = useState<{ key: string; data: Replayed } | null>(null)
  const [state, setState] = useState<{ key: string; error?: string } | null>(null)
  const running = state?.key === key && !state.error && result?.key !== key
  const run = async () => {
    setState({ key })
    try {
      const data = await api<Replayed>('/v1/alerts/backtest', {}, { method: 'POST', body: { rule: spec, days: REPLAY_DAYS } })
      setResult({ key, data })
    } catch (e) {
      setState({ key, error: (e as Error).message })
    }
  }
  const data = result?.key === key ? result.data : null
  const to = Date.now()
  const from = to - REPLAY_DAYS * 86_400_000
  const pct = (v: number) => `${Math.round(v * 1000) / 10}%`
  return (
    <div className="grid gap-2 border-t pt-3">
      <div className="flex flex-wrap items-center gap-3 text-[12px]">
        <Button variant="outline" size="sm" className="h-7 text-[12px]" disabled={running} onClick={run}>
          {running ? 'Replaying…' : `Replay on the last ${REPLAY_DAYS} days`}
        </Button>
        {data ? (
          <span className={data.firings ? 'text-foreground' : 'text-muted-foreground'}>
            Would have fired {data.firings === 1 ? 'once' : `${data.firings} times`}
            {data.firings ? `, ${pct(data.firing_share)} of the time${data.short ? `; ${data.short} over within ten minutes` : ''}` : ''}.
          </span>
        ) : state?.key === key && state.error ? (
          <span className="text-faint">Could not replay: {state.error}</span>
        ) : result ? (
          <span className="text-faint">The rule changed since the last replay.</span>
        ) : (
          <span className="text-faint">How often it would have fired, on its own data.</span>
        )}
      </div>
      {data && (
        // Two weeks as a strip: each firing a red mark where it began and for as long as it lasted.
        <div className="relative h-3 w-full overflow-hidden rounded-sm bg-secondary" role="img" aria-label={`Firings over the last ${REPLAY_DAYS} days`}>
          {data.spans.map((s) => (
            <i
              key={s.from}
              className="absolute top-0 h-full bg-error"
              title={`${clock(new Date(s.from).toISOString())}${s.to ? ` for ${Math.max(1, Math.round((s.to - s.from) / 60_000))} min` : ', still firing'}`}
              style={{ left: `${((s.from - from) / (to - from)) * 100}%`, width: `max(2px, ${(((s.to ?? to) - s.from) / (to - from)) * 100}%)` }}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function PreviewLine({ result, error, loading }: { result?: AlertResult; error: unknown; loading: boolean }) {
  if (error) return <p className="text-[12px] text-faint">Preview unavailable: {(error as Error).message}</p>
  if (!result) return <p className="text-[12px] text-faint">{loading ? 'Checking against current data…' : ''}</p>
  return (
    <p className="flex items-start gap-2 text-[12px]">
      <StatePill state={result.state} />
      <span className={cn('min-w-0', result.state === 'firing' ? 'text-foreground' : 'text-muted-foreground')}>
        {result.state === 'firing' ? 'Would fire now: ' : 'Right now: '}
        {result.message}
      </span>
    </p>
  )
}

const SEVERITY_TONE = { critical: 'border-error/40 bg-error/10 text-error', warning: 'border-warn/40 bg-warn/10 text-warn', info: 'border-border text-muted-foreground' }
/** A rule's severity, as a small tag. */
export function SeverityTag({ severity }: { severity: 'critical' | 'warning' | 'info' }) {
  return <span className={cn('inline-flex h-5 items-center rounded-[4px] border px-1.5 text-[11px] capitalize', SEVERITY_TONE[severity])}>{severity}</span>
}

/** The incident to look at: the firing now, else the latest one in the rule's history, from firing to its end. */
function incidentOf(r: AlertRule & { events: AlertEvent[] }): { from: string; to: string; label: string } | null {
  const now = new Date().toISOString()
  if (r.state?.state === 'firing') return { from: r.state.since, to: now, label: `firing since ${clock(r.state.since)}` }
  const i = r.events.findIndex((e) => e.state === 'firing')
  if (i < 0) return null
  const end = r.events[i - 1]?.at ?? now
  return { from: r.events[i]!.at, to: end, label: `last incident, ${clock(r.events[i]!.at)} to ${clock(end)}` }
}

type SilenceWindow = { id: string; reason: string; starts_at: string; ends_at: string; services: string[]; created_by: string; repeat?: 'none' | 'daily' | 'weekly' }
/** A datetime-local value for a time, in the browser's zone. */
const localInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

/**
 * Planned quiet: windows set ahead of time, for chosen services or every rule. Rules still evaluate and record;
 * nobody is told while one lasts, and what still fires at its end is sent then.
 */
function SilenceWindows({ canEdit }: { canEdit: boolean }) {
  const { data } = useApi<{ windows: SilenceWindow[] }>('/v1/alerts/windows', {}, { refetchInterval: 60_000 })
  const queryClient = useQueryClient()
  const [planning, setPlanning] = useState(false)
  const windows = data?.windows ?? []
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['/v1/alerts/windows'] }), queryClient.invalidateQueries({ queryKey: ['/v1/alerts'] })])
  const now = Date.now()
  const phase = (w: SilenceWindow) => (Date.parse(w.ends_at) <= now ? 'ended' : Date.parse(w.starts_at) > now ? 'scheduled' : 'now')
  if (!windows.length && !canEdit) return null
  return (
    <Panel
      title="Silence windows"
      actions={
        canEdit && (
          <Button size="sm" variant="outline" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setPlanning(true)}>
            <Plus className="size-3.5" /> Plan a silence
          </Button>
        )
      }
      bodyClassName="p-0"
    >
      {windows.length ? (
        <ul className="divide-y">
          {windows.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-[12.5px]">
              <span className={cn('w-20 text-[11.5px] font-medium', phase(w) === 'now' ? 'text-warn' : phase(w) === 'scheduled' ? 'text-foreground' : 'text-faint')}>{phase(w) === 'now' ? 'silencing' : phase(w)}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{w.reason}</span>
              <span className="text-muted-foreground">{w.services.length ? w.services.join(', ') : 'every rule'}</span>
              <span className="num text-muted-foreground">{clock(w.starts_at)} – {clock(w.ends_at)}{everyText(w.repeat) && `, ${everyText(w.repeat)}`}</span>
              <span className="text-faint">{w.created_by}</span>
              {canEdit && phase(w) !== 'ended' && (
                <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => api(`/v1/alerts/windows/${w.id}`, {}, { method: 'DELETE' }).then(refresh, (e: Error) => toast.error(e.message))}>
                  {phase(w) === 'now' ? 'End now' : 'Cancel'}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 py-3 text-[12.5px] text-muted-foreground">Plan quiet for a migration or a deploy ahead of time: rules about the services you choose, or every rule, notify nobody while it lasts, and anything still firing at its end is sent then.</p>
      )}
      {planning && <PlanSilence onClose={() => setPlanning(false)} onSaved={() => { setPlanning(false); void refresh() }} />}
    </Panel>
  )
}

function PlanSilence({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState(() => ({ reason: '', starts: localInput(Date.now()), ends: localInput(Date.now() + 2 * 3_600_000), services: '', every: { repeat: 'none', until: '' } as RepeatValue }))
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      const services = [...new Set(form.services.split(',').map((s) => s.trim()).filter(Boolean))]
      await api('/v1/alerts/windows', {}, { method: 'POST', body: { reason: form.reason, starts_at: new Date(form.starts).toISOString(), ends_at: new Date(form.ends).toISOString(), services, ...repeatBody(form.every) } })
      toast.success('Silence planned')
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Plan a silence</DialogTitle>
          <DialogDescription>Rules keep evaluating and recording; nobody is told while it lasts. What still fires when it ends is sent then.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="Why">
            <Input value={form.reason} autoFocus maxLength={200} placeholder="Orders database moves to the new cluster" onChange={(e) => setForm({ ...form, reason: e.target.value })} className="h-8 text-[12.5px]" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Starts (your time)"><Input type="datetime-local" value={form.starts} onChange={(e) => setForm({ ...form, starts: e.target.value })} className="h-8 text-[12.5px]" /></Field>
            <Field label="Ends (your time)"><Input type="datetime-local" value={form.ends} onChange={(e) => setForm({ ...form, ends: e.target.value })} className="h-8 text-[12.5px]" /></Field>
          </div>
          <RepeatFields value={form.every} onChange={(every) => setForm({ ...form, every })} />
          <Field label="Services (optional)">
            <Input value={form.services} placeholder="every rule; or orders, payments" onChange={(e) => setForm({ ...form, services: e.target.value })} className="h-8 text-[12.5px]" />
          </Field>
          <p className="text-[11.5px] text-faint">A rule is about a service when its query names it, or when it breaches there. At most 7 days, starting within 90; a repeating one is shorter than how often it repeats, and repeats in UTC.</p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || !form.reason.trim() || !form.starts || !form.ends}>Plan it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
