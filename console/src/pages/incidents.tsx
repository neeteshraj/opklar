import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, ArrowLeft, Copy, Plus, Trash2 } from '@/components/icons'
import { type Column, DataTable, Empty, ErrorBox, Loading, Panel, Segmented } from '@/components/kit'
import { asJudged, MetricView } from '@/components/metric-chart'
import { WatchPanel } from '@/components/replay-links'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { type AlertRule, type AlertSpec, api, type PanelQuery, useApi } from '@/lib/api'
import { ago, clock, duration } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Incident = {
  id: string
  rule_id: string
  started: string
  ended: string | null
  end_state: string | null
  first: string
  last: string
  firings: number
  acked_by?: string
  /** An alert rule, or an uptime check (rule_id "uptime:<check>"); null once deleted. */
  rule: { id: string; name: string; severity: string; kind?: 'alert' | 'uptime'; query?: PanelQuery; condition?: { window_minutes: number } } | null
}
/** In words, when the rule or check is gone. */
const deletedName = (ruleId: string) => (ruleId.startsWith('uptime:') ? 'A deleted uptime check' : 'A deleted rule')
type Item = { at: string; kind: 'fired' | 'grew' | 'resolved' | 'nodata' | 'action' | 'deploy' | 'exception' | 'note'; text: string; actor?: string; link?: Record<string, string>; bad?: boolean }

const SEVERITY: Record<string, string> = { critical: 'bg-error/15 text-error', warning: 'bg-warn/15 text-warn', info: 'bg-secondary text-muted-foreground' }
const lasted = (i: Incident) => (i.ended ? Date.parse(i.ended) : Date.now()) - Date.parse(i.started)

function Status({ i }: { i: Incident }) {
  if (!i.ended) return <span className="rounded-[3px] bg-error/15 px-1.5 py-0.5 text-[11px] font-medium text-error">{i.acked_by ? 'Acknowledged' : 'Firing'}</span>
  return <span className="rounded-[3px] bg-ok/15 px-1.5 py-0.5 text-[11px] font-medium text-ok">{i.end_state === 'nodata' ? 'Ended: no data' : 'Resolved'}</span>
}

export function IncidentsPage() {
  const search = useSearch({ from: '/incidents' })
  const navigate = useNavigate({ from: '/incidents' })
  const openActions = useApi<{ actions: ActionItem[] }>('/v1/incidents/actions', { status: 'open' }).data?.actions.length ?? 0
  const views = (
    <Segmented
      label="View"
      value={search.view ?? 'incidents'}
      onChange={(v) => navigate({ search: (s) => ({ ...s, view: v === 'incidents' ? undefined : v }) })}
      options={[
        { value: 'incidents', label: 'Incidents' },
        { value: 'actions', label: `Action items${openActions ? ` · ${openActions} open` : ''}` },
        { value: 'noise', label: 'Noise' },
      ]}
    />
  )
  return search.view === 'actions' ? <ActionItems views={views} /> : search.view === 'noise' ? <Noise views={views} /> : <IncidentList views={views} />
}

function IncidentList({ views }: { views: React.ReactNode }) {
  const range = useTimeRange('7d', '90d')
  const navigate = useNavigate()
  const { data, error, isLoading } = useApi<{ incidents: Incident[] }>('/v1/incidents', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const rows = data?.incidents ?? []
  const open = rows.filter((i) => !i.ended).length
  const columns: Column<Incident>[] = [
    { key: 'status', header: 'Status', cell: (i) => <Status i={i} />, width: '130px', sort: (i) => (i.ended ? 1 : 0) },
    {
      key: 'rule',
      header: 'Incident',
      cell: (i) => (
        <span className="grid min-w-0 gap-0.5">
          <span className="flex items-center gap-2 font-medium">
            {i.rule ? i.rule.name : <span className="text-faint">{deletedName(i.rule_id)}</span>}
            {i.rule && <span className={cn('rounded-[3px] px-1.5 text-[10.5px] font-medium', SEVERITY[i.rule.severity] ?? SEVERITY.info)}>{i.rule.severity}</span>}
          </span>
          <span className="truncate text-[12px] text-muted-foreground">{i.last}</span>
        </span>
      ),
    },
    { key: 'started', header: 'Began', cell: (i) => <span className="grid"><span className="num">{clock(i.started)}</span><span className="text-[11.5px] text-faint">{ago(i.started)}</span></span>, sort: (i) => i.started, width: '170px' },
    { key: 'lasted', header: 'Lasted', cell: (i) => <span className="num">{duration(lasted(i))}{i.ended ? '' : ' so far'}</span>, sort: lasted, align: 'right', width: '130px' },
  ]
  return (
    <>
      <PageBar title="Incidents">
        <TimeRangePicker fallback="7d" max="90d" />
      </PageBar>
      <div className="grid gap-4 p-4">
        <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted-foreground">
          {views}
          {open > 0 && <span className="rounded-full bg-error/12 px-2.5 py-0.5 font-medium text-error">{open} still firing</span>}
          <span>Each time an alert rule starts firing, or an uptime check goes down, until it resolves, with everything that happened around it.</span>
        </div>
        <ErrorBox error={error} />
        <Panel bodyClassName="p-0">
          {isLoading ? (
            <Loading rows={6} />
          ) : (
            <DataTable
              rows={rows}
              columns={columns}
              rowKey={(i) => i.id}
              initialSort={{ key: 'status', desc: false }}
              onRowClick={(i) => navigate({ to: '/incidents/$id', params: { id: i.id } })}
              empty={
                <Empty icon={<AlertTriangle className="size-5" />} title="No incidents in this period">
                  An incident begins when an alert rule starts firing or an uptime check goes down. <Link to="/alerts" className="underline">Alert rules</Link> · <Link to="/uptime" className="underline">Uptime</Link>
                </Empty>
              }
            />
          )}
        </Panel>
      </div>
    </>
  )
}

type ReviewDoc = { summary: string; root_cause: string; went_well: string; went_badly: string; actions: { text: string; owner: string; done: boolean }[] }
type ReviewView = { saved: boolean; updated_at: string | null; author: string | null; review: ReviewDoc; facts: { to_ack: number | null; to_resolve: number | null }; markdown: string }

const SECTIONS: [keyof Omit<ReviewDoc, 'actions'>, string, string][] = [
  ['summary', 'Summary', 'What happened, for someone who was not there'],
  ['root_cause', 'Root cause', 'Why it happened'],
  ['went_well', 'What went well', ''],
  ['went_badly', 'What went badly', ''],
]

/** The review: drafted from the timeline, written up by the team, shared as Markdown. */
function ReviewPanel({ id, editable }: { id: string; editable: boolean }) {
  const path = `/v1/incidents/${encodeURIComponent(id)}/review`
  const { data, error } = useApi<ReviewView>(path)
  const queryClient = useQueryClient()
  const [doc, setDoc] = useState<ReviewDoc | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (data) setDoc(data.review)
  }, [data])
  if (!data || !doc) return <ErrorBox error={error} />
  const dirty = JSON.stringify(doc) !== JSON.stringify(data.review)
  const save = async () => {
    setSaving(true)
    try {
      await api<ReviewView>(path, {}, { method: 'PUT', body: { ...doc, actions: doc.actions.filter((a) => a.text.trim()) } })
      await queryClient.invalidateQueries({ queryKey: [path] })
      toast.success('Review saved')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const copy = async () => {
    await navigator.clipboard.writeText(data.markdown)
    toast.success(dirty ? 'Copied the last saved version: save to include your changes' : 'Copied as Markdown')
  }
  const setAction = (k: number, patch: Partial<ReviewDoc['actions'][number]>) => setDoc({ ...doc, actions: doc.actions.map((a, i) => (i === k ? { ...a, ...patch } : a)) })
  return (
    <Panel
      title="Review"
      actions={
        <span className="flex items-center gap-3 text-[11.5px] text-muted-foreground">
          {data.saved ? `Saved by ${data.author} ${ago(data.updated_at!)}` : 'A draft from the timeline: not saved yet'}
          <Button variant="outline" size="sm" className="h-7 text-[12px]" onClick={copy}>
            <Copy className="size-3.5" /> Copy as Markdown
          </Button>
        </span>
      }
      bodyClassName="grid gap-4 p-4"
    >
      {SECTIONS.map(([key, label, hint]) => (
        <label key={key} className="grid gap-1.5">
          <span className="text-[12.5px] font-medium">
            {label}
            {hint && <span className="ml-2 font-normal text-faint">{hint}</span>}
          </span>
          <Textarea value={doc[key]} disabled={!editable} onChange={(e) => setDoc({ ...doc, [key]: e.target.value })} className={cn('text-[12.5px]', key === 'summary' ? 'min-h-32' : 'min-h-16')} />
        </label>
      ))}
      <div className="grid gap-2">
        <span className="text-[12.5px] font-medium">Action items</span>
        {doc.actions.map((a, k) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: action items have no id; their order is their identity while editing.
          <div key={k} className="flex flex-wrap items-center gap-2">
            <Checkbox checked={a.done} disabled={!editable} onCheckedChange={(v) => setAction(k, { done: v === true })} aria-label="Done" />
            <Input value={a.text} disabled={!editable} onChange={(e) => setAction(k, { text: e.target.value })} placeholder="What to do" aria-label="Action" className={cn('h-8 min-w-0 flex-1 text-[12.5px]', a.done && 'text-muted-foreground line-through')} />
            <Input value={a.owner} disabled={!editable} onChange={(e) => setAction(k, { owner: e.target.value })} placeholder="Owner" aria-label="Owner" className="h-8 w-44 text-[12.5px]" />
            {editable && (
              <Button variant="ghost" size="sm" className="h-8 text-muted-foreground hover:text-error" onClick={() => setDoc({ ...doc, actions: doc.actions.filter((_, i) => i !== k) })} aria-label="Remove this action">
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </div>
        ))}
        {editable && (
          <div>
            <Button variant="outline" size="sm" className="h-8 text-[12.5px]" onClick={() => setDoc({ ...doc, actions: [...doc.actions, { text: '', owner: '', done: false }] })}>
              <Plus className="size-3.5" /> Add an action item
            </Button>
          </div>
        )}
      </div>
      {editable && (
        <div className="flex items-center gap-3">
          <Button size="sm" className="h-8 text-[12.5px]" disabled={(!dirty && data.saved) || saving} onClick={save}>
            {saving ? 'Saving…' : data.saved ? 'Save changes' : 'Save the review'}
          </Button>
          {dirty && <span className="text-[12px] text-muted-foreground">Unsaved changes</span>}
        </div>
      )}
    </Panel>
  )
}

const KIND: Record<Item['kind'], { label: string; tone: string }> = {
  fired: { label: 'Fired', tone: 'bg-error' },
  grew: { label: 'Spread', tone: 'bg-error' },
  resolved: { label: 'Resolved', tone: 'bg-ok' },
  nodata: { label: 'No data', tone: 'bg-faint' },
  action: { label: 'Action', tone: 'bg-primary' },
  deploy: { label: 'Deploy', tone: 'bg-foreground/60' },
  exception: { label: 'New exception', tone: 'bg-warn' },
  note: { label: 'Note', tone: 'bg-muted-foreground' },
}

export function IncidentPage() {
  const { id } = useParams({ from: '/incidents/$id' })
  const { data, error, isLoading } = useApi<{ incident: Incident; timeline: Item[] }>(`/v1/incidents/${encodeURIComponent(id)}`, {}, { refetchInterval: 30_000 })
  const canWrite = useCan('alerts:write')
  const queryClient = useQueryClient()
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  if (isLoading) return <Loading rows={8} />
  if (!data) return <ErrorBox error={error} />
  const { incident: i, timeline } = data
  const end = i.ended ? Date.parse(i.ended) : Date.now()
  // The chart: from an hour before to a quarter hour after.
  const chartRange = { from: Date.parse(i.started) - 60 * 60_000, to: Math.min(Date.now(), end + 15 * 60_000) }
  const addNote = async () => {
    setSaving(true)
    try {
      await api(`/v1/incidents/${encodeURIComponent(id)}/notes`, {}, { method: 'POST', body: { text: note } })
      setNote('')
      await queryClient.invalidateQueries({ queryKey: [`/v1/incidents/${encodeURIComponent(id)}`] })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <PageBar
        back={
          <Link to="/incidents" aria-label="All incidents" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={i.rule?.name ?? deletedName(i.rule_id)}
      >
        {i.rule?.kind === 'uptime' ? (
          <Link to="/uptime/$id" params={{ id: i.rule.id }} className="inline-flex h-7 items-center rounded-md border px-2.5 text-[12px] text-muted-foreground hover:text-foreground">
            The uptime check
          </Link>
        ) : (
          i.rule && (
            <Link to="/alerts/$id" params={{ id: i.rule.id }} search={{}} className="inline-flex h-7 items-center rounded-md border px-2.5 text-[12px] text-muted-foreground hover:text-foreground">
              The alert rule
            </Link>
          )
        )}
      </PageBar>
      <div className="grid gap-4 p-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12.5px]">
          <Status i={i} />
          {i.rule && <span className={cn('rounded-[3px] px-1.5 py-0.5 text-[11px] font-medium', SEVERITY[i.rule.severity] ?? SEVERITY.info)}>{i.rule.severity}</span>}
          <span className="text-muted-foreground">
            Began <span className="num text-foreground">{clock(i.started)}</span> ({ago(i.started)})
          </span>
          <span className="text-muted-foreground">
            {i.ended ? 'Lasted' : 'Firing for'} <span className="num text-foreground">{duration(lasted(i))}</span>
          </span>
        </div>
        <ErrorBox error={error} />
        {i.rule?.query && (
          <Panel title="What the rule watches" bodyClassName="p-3">
            <MetricView query={asJudged(i.rule.query, i.rule.condition)} range={chartRange} height={200} />
          </Panel>
        )}
        <Panel title="Timeline" bodyClassName="p-0">
          <ol className="divide-y">
            {timeline.map((t, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two entries can share a time and text; their order is fixed.
              <li key={k} className="grid grid-cols-[150px_120px_minmax(0,1fr)] items-start gap-3 px-4 py-2.5 text-[12.5px]">
                <span className="num text-muted-foreground">{clock(t.at)}</span>
                <span className="flex items-center gap-1.5 text-[11.5px] font-medium">
                  <i className={cn('size-1.5 shrink-0 rounded-full', KIND[t.kind].tone)} />
                  {KIND[t.kind].label}
                </span>
                <span className={cn('min-w-0 break-words', t.bad && 'text-foreground', t.kind === 'note' && 'whitespace-pre-wrap')}>
                  {t.actor && <span className="font-medium">{t.actor} </span>}
                  {t.link?.fingerprint ? (
                    <Link to="/exceptions/$fingerprint" params={{ fingerprint: t.link.fingerprint }} search={{}} className="hover:underline">
                      {t.text}
                    </Link>
                  ) : t.link?.service ? (
                    <Link to="/deployments" search={{ service: t.link.service }} className="hover:underline">
                      {t.text}
                    </Link>
                  ) : (
                    t.text
                  )}
                </span>
              </li>
            ))}
          </ol>
          {canWrite && (
            <div className="grid gap-2 border-t p-4">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note: what you found, what you tried, what fixed it" aria-label="Note" className="min-h-20 text-[12.5px]" maxLength={4000} />
              <div>
                <Button size="sm" className="h-8 text-[12.5px]" disabled={!note.trim() || saving} onClick={addNote}>
                  {saving ? 'Adding…' : 'Add note'}
                </Button>
              </div>
            </div>
          )}
        </Panel>
        <WatchPanel path={`/v1/incidents/${encodeURIComponent(id)}/replays`} />
        <ReviewPanel id={id} editable={canWrite} />
      </div>
    </>
  )
}

type ActionItem = { text: string; owner: string; done: boolean; index: number; incident: string; started: string; rule: { name: string; severity: string } | null }

/** Action items from every review, open ones first: what the team said it would do, and whether it has. */
function ActionItems({ views }: { views: React.ReactNode }) {
  const search = useSearch({ from: '/incidents' })
  const navigate = useNavigate({ from: '/incidents' })
  const status = search.status ?? 'open'
  const { data, error, isLoading } = useApi<{ actions: ActionItem[] }>('/v1/incidents/actions', { status })
  const canWrite = useCan('alerts:write')
  const queryClient = useQueryClient()
  const toggle = async (a: ActionItem, done: boolean) => {
    try {
      await api(`/v1/incidents/${encodeURIComponent(a.incident)}/review/actions/${a.index}`, {}, { method: 'PUT', body: { done } })
      await queryClient.invalidateQueries({ queryKey: ['/v1/incidents/actions'] })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const columns: Column<ActionItem>[] = [
    { key: 'done', header: '', cell: (a) => <Checkbox checked={a.done} disabled={!canWrite} onCheckedChange={(v) => toggle(a, v === true)} aria-label={a.done ? 'Open it again' : 'Mark done'} />, width: '44px' },
    { key: 'text', header: 'Action', cell: (a) => <span className={cn('block py-1.5 whitespace-normal', a.done && 'text-muted-foreground line-through')}>{a.text}</span> },
    { key: 'owner', header: 'Owner', cell: (a) => (a.owner ? a.owner : <span className="text-faint">Nobody yet</span>), sort: (a) => a.owner, width: '200px' },
    {
      key: 'incident',
      header: 'From',
      cell: (a) => (
        <Link to="/incidents/$id" params={{ id: a.incident }} className="grid hover:underline">
          <span>{a.rule?.name ?? deletedName(a.incident)}</span>
          <span className="text-[11.5px] text-faint">{clock(a.started)}</span>
        </Link>
      ),
      sort: (a) => a.started,
      width: '260px',
    },
  ]
  return (
    <>
      <PageBar title="Incidents" />
      <div className="grid gap-4 p-4">
        <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted-foreground">
          {views}
          <Segmented
            label="Status"
            value={status}
            onChange={(v) => navigate({ search: (s) => ({ ...s, status: v === 'open' ? undefined : v }) })}
            options={[
              { value: 'open', label: 'Open' },
              { value: 'done', label: 'Done' },
              { value: 'all', label: 'All' },
            ]}
          />
          <span>From the reviews of every incident.</span>
        </div>
        <ErrorBox error={error} />
        <Panel bodyClassName="p-0">
          {isLoading ? (
            <Loading rows={5} />
          ) : (
            <DataTable
              rows={data?.actions ?? []}
              columns={columns}
              rowKey={(a) => `${a.incident}/${a.index}`}
              empty={
                <Empty icon={<AlertTriangle className="size-5" />} title={status === 'open' ? 'Nothing left to do' : 'No action items'}>
                  Action items come from incident reviews: open an incident and write its review.
                </Empty>
              }
            />
          )}
        </Panel>
      </div>
    </>
  )
}

type NoiseRow = {
  rule_id: string
  rule: { id: string; name: string; severity: string; enabled: boolean }
  incidents: number
  short: number
  median_minutes: number | null
  acted_share: number
  firing_share: number
  verdict: 'flapping' | 'ignored' | 'always' | 'noisy' | 'changed' | 'fine'
  suggestion: string
  change: { window_minutes?: number; reduce?: 'avg'; threshold?: number; severity?: 'info'; enabled?: false } | null
}
const VERDICT: Record<NoiseRow['verdict'], { label: string; tone: string }> = {
  always: { label: 'Always firing', tone: 'bg-error/15 text-error' },
  flapping: { label: 'Flapping', tone: 'bg-warn/15 text-warn' },
  ignored: { label: 'Ignored', tone: 'bg-warn/15 text-warn' },
  noisy: { label: 'Fires often', tone: 'bg-secondary text-foreground' },
  changed: { label: 'Changed since', tone: 'bg-secondary text-muted-foreground' },
  fine: { label: 'Fine', tone: 'bg-ok/15 text-ok' },
}

/** Which rules are noise: firing all the time, flapping, or firing without anyone acting; and what to change. */
function Noise({ views }: { views: React.ReactNode }) {
  const search = useSearch({ from: '/incidents' })
  const navigate = useNavigate({ from: '/incidents' })
  const days = [7, 30, 90].includes(search.days ?? 0) ? search.days! : 30
  const { data, error, isLoading } = useApi<{ rules: NoiseRow[] }>('/v1/incidents/noise', { days })
  const rows = data?.rules ?? []
  const loud = rows.filter((r) => r.verdict !== 'fine' && r.verdict !== 'changed').length
  const canWrite = useCan('alerts:write')
  const [applying, setApplying] = useState<NoiseRow | null>(null)
  const pct = (v: number) => `${Math.round(v * 100)}%`
  const columns: Column<NoiseRow>[] = [
    {
      key: 'rule',
      header: 'Rule',
      cell: (r) => (
        <span className="grid min-w-0 gap-1 py-2 whitespace-normal">
          <span className="flex flex-wrap items-center gap-2">
            <Link to="/alerts/$id" params={{ id: r.rule.id }} search={{}} className="font-medium hover:underline">{r.rule.name}</Link>
            <span className={cn('rounded-[3px] px-1.5 text-[10.5px] font-medium', VERDICT[r.verdict].tone)}>{VERDICT[r.verdict].label}</span>
            {!r.rule.enabled && <span className="text-[11px] text-faint">off</span>}
          </span>
          <span className="text-[12px] text-muted-foreground">{r.suggestion}</span>
          {canWrite && r.change && (
            <span>
              <Button variant="outline" size="sm" className="h-7 text-[12px]" onClick={() => setApplying(r)}>
                Apply this
              </Button>
            </span>
          )}
        </span>
      ),
    },
    { key: 'incidents', header: 'Incidents', cell: (r) => <span className="num">{r.incidents}</span>, sort: (r) => r.incidents, align: 'right', width: '90px' },
    { key: 'short', header: 'Under 10m', cell: (r) => <span className="num">{r.incidents ? r.short : '–'}</span>, sort: (r) => r.short, align: 'right', width: '90px' },
    { key: 'median', header: 'Median', cell: (r) => <span className="num">{r.median_minutes === null ? '–' : duration(r.median_minutes * 60_000)}</span>, sort: (r) => r.median_minutes ?? -1, align: 'right', width: '90px' },
    { key: 'acted', header: 'Acted on', cell: (r) => <span className="num">{r.incidents ? pct(r.acted_share) : '–'}</span>, sort: (r) => r.acted_share, align: 'right', width: '90px' },
    { key: 'firing', header: 'Time firing', cell: (r) => <span className="num">{pct(r.firing_share)}</span>, sort: (r) => r.firing_share, align: 'right', width: '100px' },
  ]
  return (
    <>
      <PageBar title="Incidents" />
      <div className="grid gap-4 p-4">
        <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted-foreground">
          {views}
          <Segmented
            label="Period"
            value={String(days)}
            onChange={(v) => navigate({ search: (s) => ({ ...s, days: v === '30' ? undefined : Number(v) }) })}
            options={[
              { value: '7', label: '7 days' },
              { value: '30', label: '30 days' },
              { value: '90', label: '90 days' },
            ]}
          />
          <span>{loud ? `${loud} of ${rows.length} rules could be quieter.` : 'Every rule here is earning its keep.'} Acted on: acknowledged, noted or reviewed.</span>
        </div>
        <ErrorBox error={error} />
        <Panel bodyClassName="p-0">
          {isLoading ? (
            <Loading rows={6} />
          ) : (
            <DataTable rows={rows} columns={columns} rowKey={(r) => r.rule_id} empty={<Empty icon={<AlertTriangle className="size-5" />} title="No alert rules yet" />} />
          )}
        </Panel>
      </div>
      {applying && <ApplyChange row={applying} onClose={() => setApplying(null)} />}
    </>
  )
}

type Backtest = { days: number; firings: number; short: number; firing_share: number }
const BACKTEST_DAYS = 14
const REDUCE: Record<string, string> = { avg: 'average', max: 'maximum', min: 'minimum', last: 'last value', sum: 'sum' }
const times = (n: number) => (n === 1 ? 'once' : `${n} times`)

/** The rule as saved, without what the server adds (its id, state, silence). */
const specOf = ({ id: _, state: __, silenced_until: ___, ...spec }: AlertRule & { events?: unknown }) => {
  const { events: _e, ...rest } = spec as typeof spec & { events?: unknown }
  return rest as AlertSpec
}

/** A noise suggestion, applied: what changes, how often the rule would have fired before and after, then save. */
function ApplyChange({ row, onClose }: { row: NoiseRow; onClose: () => void }) {
  const rule = useApi<AlertRule>(`/v1/alerts/${row.rule_id}`)
  const queryClient = useQueryClient()
  const [saving, setSaving] = useState(false)
  const [compare, setCompare] = useState<{ before: Backtest; after: Backtest } | 'error' | null>(null)
  // The replay runs once, when the rule has loaded.
  const replayed = useRef(false)
  const current = rule.data ? specOf(rule.data) : null
  const c = row.change!
  const next: AlertSpec | null = current
    ? {
        ...current,
        ...(c.severity ? { severity: c.severity } : {}),
        ...(c.enabled === false ? { enabled: false } : {}),
        condition: current.condition.type === 'threshold' && (c.window_minutes || c.reduce || c.threshold !== undefined) ? { ...current.condition, ...(c.window_minutes ? { window_minutes: c.window_minutes } : {}), ...(c.reduce ? { reduce: c.reduce } : {}), ...(c.threshold !== undefined ? { threshold: c.threshold } : {}) } : current.condition,
      }
    : null
  const replays = !!current && current.condition.type === 'threshold' && (c.window_minutes || c.reduce || c.threshold !== undefined)
  useEffect(() => {
    if (!current || !next || !replays || replayed.current) return
    replayed.current = true
    Promise.all([api<Backtest>('/v1/alerts/backtest', {}, { method: 'POST', body: { rule: current, days: BACKTEST_DAYS } }), api<Backtest>('/v1/alerts/backtest', {}, { method: 'POST', body: { rule: next, days: BACKTEST_DAYS } })])
      .then(([before, after]) => setCompare({ before, after }))
      .catch(() => setCompare('error'))
  }, [current, next, replays, compare])
  const lines: string[] = []
  if (current && next) {
    const a = current.condition
    const b = next.condition
    if (a.type === 'threshold' && b.type === 'threshold') {
      if (a.window_minutes !== b.window_minutes) lines.push(`Judged over ${a.window_minutes} minutes → ${b.window_minutes} minutes`)
      if (a.reduce !== b.reduce) lines.push(`Taking the ${REDUCE[a.reduce] ?? a.reduce} → the ${REDUCE[b.reduce] ?? b.reduce}`)
      if (a.threshold !== b.threshold) lines.push(`Threshold ${a.threshold} → ${b.threshold}`)
    }
    if (current.severity !== next.severity) lines.push(`Severity ${current.severity ?? 'warning'} → ${next.severity}`)
    if (current.enabled && next.enabled === false) lines.push('Turned off: it is no longer checked')
  }
  const share = (v: number) => `${Math.round(v * 1000) / 10}%`
  const save = async () => {
    if (!next) return
    setSaving(true)
    try {
      await api(`/v1/alerts/${row.rule_id}`, {}, { method: 'PUT', body: next })
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['/v1/incidents/noise'] }), queryClient.invalidateQueries({ queryKey: ['/v1/alerts'] })])
      toast.success(`${row.rule.name} changed`)
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Change {row.rule.name}</DialogTitle>
          <DialogDescription>{row.suggestion}</DialogDescription>
        </DialogHeader>
        {!current ? (
          <Loading rows={3} />
        ) : (
          <div className="grid gap-3 text-[12.5px]">
            <ul className="grid gap-1">
              {lines.map((l) => (
                <li key={l} className="num">{l}</li>
              ))}
            </ul>
            {replays && (
              <div className="rounded-md border bg-card px-3 py-2">
                <span className="text-muted-foreground">Over the last {BACKTEST_DAYS} days, it would have fired:</span>
                {compare === null ? (
                  <span className="block py-1 text-faint">Replaying…</span>
                ) : compare === 'error' ? (
                  <span className="block py-1 text-faint">Could not replay it over its data.</span>
                ) : (
                  <span className="num block py-1">
                    {times(compare.before.firings)}, {share(compare.before.firing_share)} of the time → <b>{times(compare.after.firings)}, {share(compare.after.firing_share)} of the time</b>
                  </span>
                )}
                <span className="text-[11.5px] text-faint">Replayed on its data at the rollups&apos; resolution: close to, not exactly, what the evaluator would have done.</span>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={!next || saving || !lines.length} onClick={save}>{saving ? 'Saving…' : 'Apply'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
