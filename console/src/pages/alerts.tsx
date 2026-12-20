import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { ArrowLeft, BellRing, MoreHorizontal, Pencil, Plus, Power, Send, Trash2, X } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { DataTable, Empty, ErrorBox, Loading, Panel, Segmented, WhereChips } from '@/components/kit'
import { GroupBy, MetricView } from '@/components/metric-chart'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  type AlertChannel,
  type AlertCondition,
  type AlertEvent,
  type AlertResult,
  type AlertRule,
  type AlertSpec,
  type AlertState,
  api,
  type MetricInfo,
  type MetricKeys,
  useApi,
} from '@/lib/api'
import { ago, clock, metricFormat } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

const STATE: Record<AlertResult['state'] | 'disabled', { label: string; className: string }> = {
  firing: { label: 'Firing', className: 'bg-error/15 text-error' },
  nodata: { label: 'No data', className: 'bg-secondary text-muted-foreground' },
  ok: { label: 'OK', className: 'bg-ok/15 text-ok' },
  disabled: { label: 'Off', className: 'bg-secondary text-faint' },
}
function StatePill({ state }: { state: keyof typeof STATE }) {
  const s = STATE[state]
  return <span className={cn('inline-flex h-5 items-center rounded-[3px] px-1.5 text-[11px] font-medium', s.className)}>{s.label}</span>
}
const stateOf = (r: AlertRule): keyof typeof STATE => (!r.enabled ? 'disabled' : (r.state?.state ?? 'ok'))

/** "above 0.5 · last over 5m", in words a person would use. */
export function conditionText(c: AlertCondition, format: (v: number) => string = String) {
  return c.type === 'threshold'
    ? `${c.op} ${format(c.threshold)} · ${c.reduce} over ${c.window_minutes}m`
    : `${c.direction === 'both' ? 'unusual' : `unusually ${c.direction === 'above' ? 'high' : 'low'}`} (${c.sensitivity}σ vs ${c.baseline_hours}h) · ${c.reduce} over ${c.window_minutes}m`
}

export function AlertsPage() {
  const search = useSearch({ from: '/alerts' })
  const navigate = useNavigate({ from: '/alerts' })
  const list = useApi<{ rules: AlertRule[] }>('/v1/alerts', {}, { refetchInterval: 15_000 })
  const events = useApi<{ events: AlertEvent[] }>('/v1/alerts/events', { limit: 50 }, { refetchInterval: 15_000 })
  const names = new Map((list.data?.rules ?? []).map((r) => [r.id, r.name]))
  const creating = search.create ? draftFrom(search) : null
  const close = () => navigate({ search: {}, replace: true })

  return (
    <>
      <PageBar title="Alerts">
        <Button size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => navigate({ search: { create: true } })}>
          <Plus className="size-3.5" /> New alert rule
        </Button>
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
                  Alert on any metric: a fixed threshold, or a value that is unusual for the hours before it. Notifications go to webhooks and Slack.
                </Empty>
              }
              columns={[
                { key: 'state', header: 'State', cell: (r) => <StatePill state={stateOf(r)} />, sort: (r) => ['firing', 'nodata', 'ok', 'disabled'].indexOf(stateOf(r)) },
                { key: 'name', header: 'Rule', cell: (r) => <span className="font-medium">{r.name}</span>, sort: (r) => r.name.toLowerCase() },
                { key: 'metric', header: 'Metric', cell: (r) => <span className="num text-muted-foreground">{r.query.agg ? `${r.query.agg}(${r.query.metric})` : r.query.metric}</span> },
                { key: 'condition', header: 'Condition', cell: (r) => <span className="text-muted-foreground">{conditionText(r.condition)}</span> },
                { key: 'since', header: 'Since', align: 'right', cell: (r) => <span className="text-muted-foreground">{r.enabled && r.state ? ago(r.state.since) : '–'}</span>, sort: (r) => r.state?.since ?? '' },
              ]}
            />
          )}
        </Panel>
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
  const path = `/v1/alerts/${id}`
  const rule = useApi<AlertRule & { events: AlertEvent[] }>(path, {}, { refetchInterval: 15_000 })
  const catalog = useApi<{ metrics: MetricInfo[] }>('/v1/metrics')
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const r = rule.data
  if (!r) return rule.error ? <div className="p-4"><ErrorBox error={rule.error} /></div> : <Loading />

  const info = catalog.data?.metrics.find((m) => m.metric === r.query.metric)
  const format = metricFormat(info?.unit ?? '', r.query.agg ?? '')
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: [path] })
    queryClient.invalidateQueries({ queryKey: ['/v1/alerts'] })
  }
  const { id: _, state: __, ...spec } = r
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
        <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" /> Edit
        </Button>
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
        <TimeRangePicker fallback="6h" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <Panel bodyClassName="grid gap-2 p-3 text-[12.5px] sm:grid-cols-[120px_1fr]">
          <Fact label="Now">{r.enabled ? (r.state?.message ?? 'Waiting for the first evaluation') : 'Turned off: not evaluated, never notifies'}</Fact>
          {r.enabled && r.state && <Fact label="Since">{`${clock(r.state.since)} (${ago(r.state.since)}), checked ${ago(r.state.evaluated_at)}`}</Fact>}
          <Fact label="Query"><span className="num">{r.query.agg ? `${r.query.agg}(${r.query.metric})` : r.query.metric}{r.query.group_by?.length ? ` by ${r.query.group_by.join(', ')}` : ''}{r.query.where?.length ? ` where ${r.query.where.join(', ')}` : ''}</span></Fact>
          <Fact label="Condition">{conditionText(r.condition, (v) => format(v))}</Fact>
          <Fact label="Notifies">{r.channels.length ? r.channels.map((c) => (c.type === 'email' ? `Email ${c.to.join(', ')}` : `${c.type === 'slack' ? 'Slack' : 'Webhook'} ${new URL(c.url).host}`)).join(', ') : <span className="text-faint">nobody: add a channel to be told</span>}</Fact>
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
              ]}
            />
          </Panel>
        )}
        <Panel title="The query" bodyClassName="p-3">
          <MetricView query={r.query} range={range} height={220} threshold={r.condition.type === 'threshold' ? r.condition.threshold : undefined} />
        </Panel>
        <Panel title="History" bodyClassName="p-1">
          <EventList events={r.events} />
        </Panel>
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
const THRESHOLD: AlertCondition = { type: 'threshold', reduce: 'avg', window_minutes: 5, op: 'above', threshold: 0 }
const ANOMALY: AlertCondition = { type: 'anomaly', reduce: 'avg', window_minutes: 10, direction: 'both', sensitivity: 3, baseline_hours: 6 }
function draftFrom(s: { metric?: string; agg?: string; group_by?: string[]; where?: string[] }): Draft {
  return { name: s.metric ? `${s.metric} alert` : '', enabled: true, query: { source: 'metrics', metric: s.metric ?? '', agg: s.agg, group_by: s.group_by, where: s.where }, condition: THRESHOLD, channels: [] }
}

function RuleEditor({ initial, id, onClose, onSaved }: { initial: Draft; id?: string; onClose: () => void; onSaved: (r: AlertRule) => void }) {
  const [d, setD] = useState<Draft>(initial)
  const range = useTimeRange('6h')
  const catalog = useApi<{ metrics: MetricInfo[] }>('/v1/metrics')
  // Says whether this server can send email.
  const rules = useApi<{ email: boolean }>('/v1/alerts')
  const info = catalog.data?.metrics.find((m) => m.metric === d.query.metric)
  const agg = info && d.query.agg && info.aggregations.includes(d.query.agg) ? d.query.agg : info?.aggregations[0]
  const keys = useApi<MetricKeys>(d.query.metric ? `/v1/metrics/${encodeURIComponent(d.query.metric)}/attributes` : null, { from: iso(range.from), to: iso(range.to) })
  const spec = { ...d, name: d.name || 'preview', query: { ...d.query, agg } }
  // What the rule would say right now, refreshed as it is edited.
  const preview = useQuery({
    queryKey: ['alert-preview', spec],
    queryFn: () => api<AlertResult>('/v1/alerts/preview', {}, { method: 'POST', body: spec }),
    enabled: !!d.query.metric,
    retry: false,
  })
  const [saving, setSaving] = useState(false)
  const setQuery = (q: Partial<Draft['query']>) => setD((x) => ({ ...x, query: { ...x.query, ...q } }))
  const setCond = (c: Partial<AlertCondition>) => setD((x) => ({ ...x, condition: { ...x.condition, ...c } as AlertCondition }))
  useEffect(() => {
    if (!d.query.metric && catalog.data?.metrics[0]) setQuery({ metric: catalog.data.metrics[0].metric })
  }, [catalog.data])
  const c = d.condition
  const save = async () => {
    setSaving(true)
    try {
      const body = { ...d, query: { ...d.query, agg } }
      const saved = await api<AlertRule>(id ? `/v1/alerts/${id}` : '/v1/alerts', {}, { method: id ? 'PUT' : 'POST', body })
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

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{id ? 'Edit alert rule' : 'New alert rule'}</DialogTitle>
          <DialogDescription>Checked every minute. Notifications go out when the rule starts firing and when it resolves.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Name">
            <Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Checkout latency too high" className="h-8 rounded-md text-[12.5px]" maxLength={200} />
          </Field>
          <Field label="Metric">
            <Select value={d.query.metric} onValueChange={(metric) => setQuery({ metric, agg: undefined, group_by: undefined })}>
              <SelectTrigger className="num h-8 w-full rounded-md text-[12.5px]" aria-label="Metric">
                <SelectValue placeholder={catalog.isLoading ? 'Loading…' : 'No metrics yet'} />
              </SelectTrigger>
              <SelectContent>
                {(catalog.data?.metrics ?? []).map((m) => (
                  <SelectItem key={m.metric} value={m.metric} className="num text-[12.5px]">
                    {m.metric}
                    <span className="ml-2 font-sans text-[11px] text-faint">{m.kind}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {info && (
            <div className="flex flex-wrap items-center gap-2">
              <Segmented label="Aggregation" value={agg ?? ''} onChange={(a) => setQuery({ agg: a })} options={info.aggregations.map((a) => ({ value: a, label: a }))} />
              <GroupBy keys={keys.data?.keys ?? []} value={d.query.group_by ?? []} onChange={(g) => setQuery({ group_by: g.length ? g : undefined })} />
              <WhereChips where={d.query.where ?? []} onChange={(w) => setQuery({ where: w.length ? w : undefined })} />
            </div>
          )}
          {!!d.query.group_by?.length && <p className="-mt-2 text-[11.5px] text-faint">Each {d.query.group_by.join(' and ')} is judged on its own; the rule fires if any of them breaches.</p>}

          <div className="grid gap-3 rounded-md border p-3">
            <Segmented
              label="Condition"
              value={c.type}
              onChange={(t) => setD({ ...d, condition: t === 'threshold' ? { ...THRESHOLD, reduce: c.reduce } : { ...ANOMALY, reduce: c.reduce } })}
              options={[
                { value: 'threshold', label: 'Threshold' },
                { value: 'anomaly', label: 'Anomaly' },
              ]}
            />
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Take the">
                <Segmented label="Reduce" value={c.reduce} onChange={(reduce) => setCond({ reduce })} options={(['avg', 'max', 'min', 'last'] as const).map((v) => ({ value: v, label: v }))} />
              </Field>
              {num('Over minutes', c.window_minutes, (window_minutes) => setCond({ window_minutes }), { min: 1, max: c.type === 'anomaly' ? 120 : 1440 })}
              {c.type === 'threshold' ? (
                <>
                  <Field label="Fire when">
                    <Segmented label="Direction" value={c.op} onChange={(op) => setCond({ op })} options={[{ value: 'above', label: 'above' }, { value: 'below', label: 'below' }]} />
                  </Field>
                  {num(info?.unit ? `Threshold (${info.unit})` : 'Threshold', c.threshold, (threshold) => setCond({ threshold }), { step: 0.001 })}
                </>
              ) : (
                <>
                  <Field label="Fire when">
                    <Segmented label="Direction" value={c.direction} onChange={(direction) => setCond({ direction })} options={[{ value: 'both', label: 'unusual' }, { value: 'above', label: 'high' }, { value: 'below', label: 'low' }]} />
                  </Field>
                  {num('By σ', c.sensitivity, (sensitivity) => setCond({ sensitivity }), { min: 1, max: 10, step: 0.5 })}
                  {num('Against hours', c.baseline_hours, (baseline_hours) => setCond({ baseline_hours }), { min: 1, max: 24 })}
                </>
              )}
            </div>
            <PreviewLine result={preview.data} error={preview.error} loading={preview.isFetching} />
          </div>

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
          <Button size="sm" disabled={saving || !d.name.trim() || !d.query.metric} onClick={save}>{id ? 'Save rule' : 'Create rule'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** One notification channel. Email addresses are typed as text and kept as a list. */
function ChannelRow({ channel: ch, email, onChange, onRemove }: { channel: AlertChannel; email: boolean; onChange: (c: AlertChannel) => void; onRemove: () => void }) {
  const [addresses, setAddresses] = useState(ch.type === 'email' ? ch.to.join(', ') : '')
  const types = [
    { value: 'email' as const, label: 'Email' },
    { value: 'slack' as const, label: 'Slack' },
    { value: 'webhook' as const, label: 'Webhook' },
  ].filter((t) => t.value !== 'email' || email || ch.type === 'email')
  const setType = (type: AlertChannel['type']) => onChange(type === 'email' ? { type, to: [] } : { type, url: ch.type === 'email' ? '' : ch.url })
  return (
    <div className="flex items-center gap-2">
      <Segmented label="Channel type" value={ch.type} onChange={setType} options={types} />
      {ch.type === 'email' ? (
        <Input
          value={addresses}
          onChange={(e) => {
            setAddresses(e.target.value)
            onChange({ type: 'email', to: e.target.value.split(/[\s,;]+/).filter(Boolean) })
          }}
          placeholder="oncall@example.com, team@example.com"
          aria-label="Email addresses"
          className="num h-8 flex-1 rounded-md text-[12px]"
        />
      ) : (
        <Input
          value={ch.url}
          onChange={(e) => onChange({ type: ch.type, url: e.target.value })}
          placeholder={ch.type === 'slack' ? 'https://hooks.slack.com/services/…' : 'https://example.com/oriel-alerts'}
          aria-label={`${ch.type} URL`}
          className="num h-8 flex-1 rounded-md text-[12px]"
        />
      )}
      <Button variant="ghost" size="icon" className="size-8 rounded-md" aria-label="Remove channel" onClick={onRemove}>
        <X className="size-3.5" />
      </Button>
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

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1">
      <span className="text-[11px] font-medium tracking-[0.04em] text-faint uppercase">{label}</span>
      {children}
    </div>
  )
}
