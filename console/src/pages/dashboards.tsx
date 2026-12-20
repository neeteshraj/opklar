import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { ArrowLeft, ChevronDown, Copy, LayoutDashboard, MoreHorizontal, MoveLeft, MoveRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { panelId } from '@/components/add-to-dashboard'
import { DataTable, Empty, ErrorBox, Loading, Panel, Segmented, WhereChips } from '@/components/kit'
import { GroupBy, MetricView, queryLabel } from '@/components/metric-chart'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  api,
  type Dashboard,
  type DashboardPanel,
  type DashboardSummary,
  type LogFacets,
  type LogPanelQuery,
  type MetricInfo,
  type MetricKeys,
  type MetricPanelQuery,
  type PanelQuery,
  type PanelView,
  type PanelWidth,
  type ServiceSummary,
  type TraceMeasure,
  type TracePanelQuery,
  useApi,
} from '@/lib/api'
import { ago } from '@/lib/format'
import { iso } from '@/lib/time'

export function DashboardsPage() {
  const list = useApi<{ dashboards: DashboardSummary[] }>('/v1/dashboards')
  const navigate = useNavigate()
  const search = useSearch({ from: '/dashboards' })
  const create = async () => {
    const d = await api<Dashboard>('/v1/dashboards', {}, { method: 'POST', body: { title: 'Untitled dashboard', panels: [] } })
    navigate({ to: '/dashboards/$id', params: { id: d.id }, search: { range: search.range } })
  }
  return (
    <>
      <PageBar title="Dashboards">
        <Button size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => create().catch((e: Error) => toast.error(e.message))}>
          <Plus className="size-3.5" /> New dashboard
        </Button>
      </PageBar>
      <div className="p-4">
        <ErrorBox error={list.error} />
        <Panel bodyClassName="p-1">
          {list.isLoading ? (
            <Loading />
          ) : (
            <DataTable
              rows={list.data?.dashboards ?? []}
              rowKey={(d) => d.id}
              onRowClick={(d) => navigate({ to: '/dashboards/$id', params: { id: d.id }, search: { range: search.range } })}
              initialSort={{ key: 'title', desc: false }}
              empty={
                <Empty icon={<LayoutDashboard className="size-5" />} title="No dashboards yet">
                  Create one here, or use Add to dashboard on any chart in Metrics.
                </Empty>
              }
              columns={[
                { key: 'title', header: 'Dashboard', cell: (d) => <span className="font-medium">{d.title}</span>, sort: (d) => d.title.toLowerCase() },
                { key: 'description', header: 'Description', cell: (d) => <span className="text-muted-foreground">{d.description || '–'}</span> },
                { key: 'panels', header: 'Panels', align: 'right', cell: (d) => d.panels, sort: (d) => d.panels },
                { key: 'updated', header: 'Updated', align: 'right', cell: (d) => <span className="text-muted-foreground">{ago(d.updated_at)}</span>, sort: (d) => d.updated_at },
              ]}
            />
          )}
        </Panel>
      </div>
    </>
  )
}

export function DashboardPage() {
  const { id } = useParams({ from: '/dashboards/$id' })
  const search = useSearch({ from: '/dashboards/$id' })
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const range = useTimeRange()
  const path = `/v1/dashboards/${id}`
  const dash = useApi<Dashboard>(path)
  const [editing, setEditing] = useState<DashboardPanel | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)

  // Changes show at once and are saved in the background; a failed save puts the saved version back.
  const save = (next: Dashboard) => {
    queryClient.setQueryData([path, {}], next)
    api<Dashboard>(path, {}, { method: 'PUT', body: next }).then(
      () => queryClient.invalidateQueries({ queryKey: ['/v1/dashboards'] }),
      (err: Error) => {
        toast.error(`Not saved: ${err.message}`)
        queryClient.invalidateQueries({ queryKey: [path] })
      },
    )
  }
  const d = dash.data
  if (!d) return <>{dash.error ? <div className="p-4"><ErrorBox error={dash.error} /></div> : <Loading />}</>

  const panels = d.panels
  const setPanels = (p: DashboardPanel[]) => save({ ...d, panels: p })
  const move = (i: number, by: number) => {
    const p = [...panels]
    const [x] = p.splice(i, 1)
    p.splice(Math.max(0, Math.min(p.length, i + by)), 0, x!)
    setPanels(p)
  }
  const remove = async () => {
    await api(path, {}, { method: 'DELETE' }).catch((e: Error) => toast.error(e.message))
    queryClient.invalidateQueries({ queryKey: ['/v1/dashboards'] })
    navigate({ to: '/dashboards', search: { range: search.range } })
  }

  return (
    <>
      <PageBar
        back={
          <Link to="/dashboards" search={{ range: search.range, from: search.from, to: search.to }} aria-label="All dashboards" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={
          renaming ? (
            <TitleInput value={d.title} onDone={(title) => { setRenaming(false); if (title && title !== d.title) save({ ...d, title }) }} />
          ) : (
            <button type="button" className="rounded-[3px] px-1 hover:bg-secondary" title="Rename" onClick={() => setRenaming(true)}>
              {d.title}
            </button>
          )
        }
      >
        <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setEditing(newPanel())}>
          <Plus className="size-3.5" /> Add panel
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" className="size-7 rounded-md" aria-label="Dashboard actions">
              <MoreHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem className="text-[12.5px]" onSelect={() => setRenaming(true)}><Pencil /> Rename</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" className="text-[12.5px]" onSelect={() => setDeleting(true)}><Trash2 /> Delete dashboard</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <TimeRangePicker />
      </PageBar>

      <div className="p-4">
        {panels.length === 0 ? (
          <Panel>
            <Empty icon={<LayoutDashboard className="size-5" />} title="This dashboard is empty">
              <span className="flex flex-col items-center gap-3">
                Add a panel for any metric: a line chart, a single number or a table.
                <Button size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setEditing(newPanel())}><Plus className="size-3.5" /> Add panel</Button>
              </span>
            </Empty>
          </Panel>
        ) : (
          <div className="grid grid-cols-12 gap-3">
            {panels.map((p, i) => (
              <section
                key={p.id}
                aria-label={p.title || queryLabel(p.query)}
                className="col-span-12 min-w-0 lg:col-span-(--w)"
                style={{ '--w': p.width } as CSSProperties}
              >
                <Panel
                  className="h-full"
                  bodyClassName="p-3"
                  title={<span className="truncate">{p.title || queryLabel(p.query)}</span>}
                  actions={
                    <PanelMenu
                      onEdit={() => setEditing(p)}
                      onDuplicate={() => setPanels([...panels.slice(0, i + 1), { ...p, id: panelId() }, ...panels.slice(i + 1)])}
                      onMove={i > 0 || i < panels.length - 1 ? (by) => move(i, by) : undefined}
                      first={i === 0}
                      last={i === panels.length - 1}
                      onRemove={() => setPanels(panels.filter((x) => x.id !== p.id))}
                    />
                  }
                >
                  <MetricView query={p.query} view={p.view} range={range} height={p.width <= 4 ? 160 : 200} />
                </Panel>
              </section>
            ))}
          </div>
        )}
      </div>

      {editing && (
        <PanelEditor
          initial={editing}
          creating={!panels.some((x) => x.id === editing.id)}
          range={range}
          onClose={() => setEditing(null)}
          onSave={(p) => {
            setPanels(panels.some((x) => x.id === p.id) ? panels.map((x) => (x.id === p.id ? p : x)) : [...panels, p])
            setEditing(null)
          }}
        />
      )}
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {d.title}?</DialogTitle>
            <DialogDescription>The dashboard and its {panels.length} panels are removed for everyone in this project. The data they show is kept.</DialogDescription>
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

const newPanel = (): DashboardPanel => ({ id: panelId(), title: '', view: 'line', width: 6, query: { source: 'metrics', metric: '' } })

function TitleInput({ value, onDone }: { value: string; onDone: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  return (
    <form onSubmit={(e) => { e.preventDefault(); onDone(draft.trim()) }}>
      <Input autoFocus aria-label="Dashboard name" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => onDone(draft.trim())} onKeyDown={(e) => e.key === 'Escape' && onDone(value)} className="h-7 w-72 rounded-md text-[13px]" maxLength={200} />
    </form>
  )
}

function PanelMenu({ onEdit, onDuplicate, onMove, first, last, onRemove }: { onEdit: () => void; onDuplicate: () => void; onMove?: (by: number) => void; first: boolean; last: boolean; onRemove: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-6 rounded-md text-muted-foreground" aria-label="Panel actions">
          <MoreHorizontal className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuItem className="text-[12.5px]" onSelect={onEdit}><Pencil /> Edit</DropdownMenuItem>
        <DropdownMenuItem className="text-[12.5px]" onSelect={onDuplicate}><Copy /> Duplicate</DropdownMenuItem>
        {onMove && !first && <DropdownMenuItem className="text-[12.5px]" onSelect={() => onMove(-1)}><MoveLeft /> Move earlier</DropdownMenuItem>}
        {onMove && !last && <DropdownMenuItem className="text-[12.5px]" onSelect={() => onMove(1)}><MoveRight /> Move later</DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" className="text-[12.5px]" onSelect={onRemove}><Trash2 /> Remove</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const VIEWS: { value: PanelView; label: string }[] = [
  { value: 'line', label: 'Line' },
  { value: 'stat', label: 'Number' },
  { value: 'table', label: 'Table' },
]
const WIDTHS: { value: `${PanelWidth}`; label: string }[] = [
  { value: '3', label: '¼' },
  { value: '4', label: '⅓' },
  { value: '6', label: '½' },
  { value: '8', label: '⅔' },
  { value: '12', label: 'Full' },
]

const SOURCES: { value: PanelQuery['source']; label: string }[] = [
  { value: 'metrics', label: 'Metrics' },
  { value: 'traces', label: 'Traces' },
  { value: 'logs', label: 'Logs' },
]
/** What a panel starts with when its source is picked. */
const START: Record<PanelQuery['source'], PanelQuery> = {
  metrics: { source: 'metrics', metric: '' },
  traces: { source: 'traces', measure: 'p95', group_by: 'service' },
  logs: { source: 'logs', measure: 'count', group_by: 'level' },
}

function PanelEditor({
  initial,
  creating,
  range,
  onClose,
  onSave,
}: { initial: DashboardPanel; creating: boolean; range: { from: number; to: number }; onClose: () => void; onSave: (p: DashboardPanel) => void }) {
  const [p, setP] = useState(initial)
  const q = p.query
  const setQuery = (query: PanelQuery) => setP((x) => ({ ...x, query }))
  const ready = q.source !== 'metrics' || (!!q.metric && !!q.agg)

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{creating ? 'Add panel' : 'Edit panel'}</DialogTitle>
          <DialogDescription>A metric, requests and latency from traces, or a count of logs. The preview uses the dashboard's time range.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="Source">
            <Segmented label="Source" value={q.source} onChange={(source) => setQuery(START[source])} options={SOURCES} />
          </Field>
          {q.source === 'metrics' && <MetricFields query={q} range={range} onChange={setQuery} />}
          {q.source === 'traces' && <TraceFields query={q} range={range} onChange={setQuery} />}
          {q.source === 'logs' && <LogFields query={q} range={range} onChange={setQuery} />}
          <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
            <Field label="Title">
              <Input value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} placeholder={queryLabel(q) || 'Panel title'} className="h-8 rounded-md text-[12.5px]" maxLength={200} />
            </Field>
            <Field label="Show as">
              <Segmented label="Show as" value={p.view} onChange={(view) => setP({ ...p, view })} options={VIEWS} />
            </Field>
            <Field label="Width">
              <Segmented label="Width" value={`${p.width}`} onChange={(w) => setP({ ...p, width: Number(w) as PanelWidth })} options={WIDTHS} />
            </Field>
          </div>
          <Panel title={p.title || queryLabel(q) || 'Preview'} bodyClassName="p-3">
            {ready ? <MetricView query={q} view={p.view} range={range} height={200} /> : <Loading rows={4} />}
          </Panel>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={!ready} onClick={() => onSave({ ...p, title: p.title.trim() })}>
            {creating ? 'Add panel' : 'Save panel'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type FieldsProps<Q> = { query: Q; range: { from: number; to: number }; onChange: (q: Q) => void }
// Segmented controls need a value for "none"; the query leaves the field out.
const orNone = <T extends string>(v: T | '') => (v === '' ? undefined : v)

function MetricFields({ query: q, range, onChange }: FieldsProps<MetricPanelQuery>) {
  const catalog = useApi<{ metrics: MetricInfo[] }>('/v1/metrics')
  const info = catalog.data?.metrics.find((m) => m.metric === q.metric)
  const keys = useApi<MetricKeys>(q.metric ? `/v1/metrics/${encodeURIComponent(q.metric)}/attributes` : null, { from: iso(range.from), to: iso(range.to) })
  // A new panel opens on the first metric, and a metric starts on its default aggregation, so the preview has something to show.
  useEffect(() => {
    if (!q.metric && catalog.data?.metrics[0]) onChange({ ...q, metric: catalog.data.metrics[0].metric })
    else if (info && !(q.agg && info.aggregations.includes(q.agg))) onChange({ ...q, agg: info.aggregations[0] })
  }, [catalog.data, info, q.metric, q.agg])
  return (
    <>
      <Field label="Metric">
        <Select value={q.metric} onValueChange={(metric) => onChange({ source: 'metrics', metric })}>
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
          <Segmented label="Aggregation" value={q.agg ?? ''} onChange={(agg) => onChange({ ...q, agg })} options={info.aggregations.map((a) => ({ value: a, label: a }))} />
          <GroupBy keys={keys.data?.keys ?? []} value={q.group_by ?? []} onChange={(g) => onChange({ ...q, group_by: g.length ? g : undefined })} />
          <WhereChips where={q.where ?? []} onChange={(w) => onChange({ ...q, where: w.length ? w : undefined })} />
        </div>
      )}
    </>
  )
}

const TRACE_MEASURES: { value: TraceMeasure; label: string }[] = [
  { value: 'rate', label: 'Requests/s' },
  { value: 'errors', label: 'Errors/s' },
  { value: 'error_rate', label: 'Error rate' },
  { value: 'p50', label: 'p50' },
  { value: 'p95', label: 'p95' },
  { value: 'p99', label: 'p99' },
]

function TraceFields({ query: q, range, onChange }: FieldsProps<TracePanelQuery>) {
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', { from: iso(range.from), to: iso(range.to) })
  return (
    <>
      <Field label="Measure">
        <Segmented label="Measure" value={q.measure} onChange={(measure) => onChange({ ...q, measure })} options={TRACE_MEASURES} />
      </Field>
      <div className="flex flex-wrap items-end gap-2">
        <MultiPick label="Services" all="all services" options={(services.data?.services ?? []).map((s) => s.service)} value={q.service ?? []} onChange={(service) => onChange({ ...q, service: service.length ? service : undefined })} />
        <Input
          value={q.operation ?? ''}
          onChange={(e) => onChange({ ...q, operation: e.target.value || undefined })}
          placeholder="Operation, e.g. POST /checkout"
          aria-label="Operation"
          className="num h-8 w-56 rounded-md text-[12px]"
        />
        <Segmented
          label="Group by"
          value={q.group_by ?? ''}
          onChange={(g) => onChange({ ...q, group_by: orNone(g) })}
          options={[
            { value: '', label: 'Together' },
            { value: 'service', label: 'By service' },
            { value: 'operation', label: 'By operation' },
          ]}
        />
        <Segmented
          label="Spans"
          value={q.kind ?? 'entry'}
          onChange={(kind) => onChange({ ...q, kind: kind === 'entry' ? undefined : kind })}
          options={[
            { value: 'entry', label: 'Requests received' },
            { value: 'all', label: 'All spans' },
          ]}
        />
      </div>
      <WhereChips where={q.where ?? []} onChange={(w) => onChange({ ...q, where: w.length ? w : undefined })} />
    </>
  )
}

const LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace']

function LogFields({ query: q, range, onChange }: FieldsProps<LogPanelQuery>) {
  const facets = useApi<LogFacets>('/v1/logs/facets', { from: iso(range.from), to: iso(range.to) })
  const [text, setText] = useState(q.q ?? '')
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Segmented
          label="Measure"
          value={q.measure}
          onChange={(measure) => onChange({ ...q, measure })}
          options={[
            { value: 'count', label: 'Count' },
            { value: 'rate', label: 'Per second' },
          ]}
        />
        <MultiPick label="Levels" all="all levels" options={LEVELS} value={q.level ?? []} onChange={(level) => onChange({ ...q, level: level.length ? level : undefined })} />
        <MultiPick label="Services" all="all services" options={(facets.data?.services ?? []).map((s) => s.value)} value={q.service ?? []} onChange={(service) => onChange({ ...q, service: service.length ? service : undefined })} />
        <Segmented
          label="Group by"
          value={q.group_by ?? ''}
          onChange={(g) => onChange({ ...q, group_by: orNone(g) })}
          options={[
            { value: '', label: 'Together' },
            { value: 'level', label: 'By level' },
            { value: 'service', label: 'By service' },
          ]}
        />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onChange({ ...q, q: text.trim() || undefined })
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => onChange({ ...q, q: text.trim() || undefined })} placeholder="Only logs containing this text (Enter to apply)" aria-label="Log text" className="num h-8 rounded-md text-[12px]" />
      </form>
      <WhereChips where={q.where ?? []} onChange={(w) => onChange({ ...q, where: w.length ? w : undefined })} />
    </>
  )
}

/** Pick any number of values; none picked means all. */
function MultiPick({ label, all, options, value, onChange }: { label: string; all: string; options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const shown = [...new Set([...value, ...options])]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 max-w-72 gap-1.5 rounded-md text-[12px] font-normal">
          <span className="text-muted-foreground">{label}</span>
          <span className="num truncate">{value.length ? value.join(', ') : all}</span>
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-60 overflow-y-auto">
        {shown.length === 0 && <div className="px-2 py-1.5 text-[12px] text-faint">Nothing in this time range</div>}
        {shown.map((o) => (
          <DropdownMenuCheckboxItem
            key={o}
            className="num text-[12px]"
            checked={value.includes(o)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(on) => onChange(on ? [...value, o] : value.filter((v) => v !== o))}
          >
            {o}
          </DropdownMenuCheckboxItem>
        ))}
        {value.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-[12px]" onSelect={() => onChange([])}>
              Clear: {all}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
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
