import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { ArrowLeft, BellRing, Copy, LayoutDashboard, MoreHorizontal, MoveLeft, MoveRight, Pencil, Plus, Trash2 } from '@/components/icons'
import { type CSSProperties, useState } from 'react'
import { toast } from 'sonner'
import { panelId } from '@/components/add-to-dashboard'
import { DataTable, Empty, ErrorBox, Loading, Panel, Segmented, ServiceName } from '@/components/kit'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TEMPLATES } from '@/lib/dashboard-templates'
import { iso } from '@/lib/time'
import { MetricView, queryLabel } from '@/components/metric-chart'
import { Field, isReady, QueryEditor } from '@/components/query-fields'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { api, type Dashboard, type DashboardPanel, type DashboardSummary, type PanelQuery, type PanelView, type PanelWidth, queryKeyOf, useApi } from '@/lib/api'
import { useCan } from '@/lib/session'
import { ago } from '@/lib/format'

export function DashboardsPage() {
  const list = useApi<{ dashboards: DashboardSummary[] }>('/v1/dashboards')
  const navigate = useNavigate()
  const search = useSearch({ from: '/dashboards' })
  const canEdit = useCan('dashboards:write')
  const create = async (from?: (typeof TEMPLATES)[number]) => {
    const body = from ? { title: from.title, description: from.description, panels: from.panels.map((p) => ({ ...p, id: panelId() })) } : { title: 'Untitled dashboard', panels: [] }
    const d = await api<Dashboard>('/v1/dashboards', {}, { method: 'POST', body })
    navigate({ to: '/dashboards/$id', params: { id: d.id }, search: { range: search.range } })
  }
  return (
    <>
      <PageBar title="Dashboards">
        {canEdit && (
          <Button size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => create().catch((e: Error) => toast.error(e.message))}>
            <Plus className="size-3.5" /> New dashboard
          </Button>
        )}
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={list.error} />
        {canEdit && (
        <section aria-label="Templates" className="grid gap-3 sm:grid-cols-3">
          {TEMPLATES.map((t) => (
            <button
              type="button"
              key={t.key}
              onClick={() => create(t).catch((e: Error) => toast.error(e.message))}
              className="group grid gap-1 rounded-md border bg-panel p-3 text-left transition-colors hover:border-primary/50 hover:bg-accent/40"
            >
              <span className="flex items-center gap-2 text-[13px] font-medium">
                <LayoutDashboard className="size-3.5 text-faint group-hover:text-primary" />
                {t.title}
                <span className="ml-auto text-[11px] font-normal text-faint">{t.panels.length} panels</span>
              </span>
              <span className="text-[12px] text-muted-foreground">{t.description}</span>
            </button>
          ))}
        </section>
        )}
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
                  {canEdit ? 'Start from a template above, create an empty one, or use Add to dashboard on any chart.' : 'Editors and admins of this project can create them.'}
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
  const canEdit = useCan('dashboards:write')
  const canAlert = useCan('alerts:write')
  const path = `/v1/dashboards/${id}`
  const services = useApi<{ services: { service: string }[] }>('/v1/services', { from: iso(range.from), to: iso(range.to) }, { staleTime: 60_000 })
  const dash = useApi<Dashboard>(path)
  const [editing, setEditing] = useState<DashboardPanel | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)

  // Changes show at once and are saved in the background; a failed save puts the saved version back.
  const save = (next: Dashboard) => {
    queryClient.setQueryData(queryKeyOf(path), next)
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
          !canEdit ? (
            d.title
          ) : renaming ? (
            <TitleInput value={d.title} onDone={(title) => { setRenaming(false); if (title && title !== d.title) save({ ...d, title }) }} />
          ) : (
            <button type="button" className="rounded-[3px] px-1 hover:bg-secondary" title="Rename" onClick={() => setRenaming(true)}>
              {d.title}
            </button>
          )
        }
      >
        <Select value={search.service ?? ALL} onValueChange={(v) => navigate({ to: '/dashboards/$id', params: { id }, search: (s) => ({ ...s, service: v === ALL ? undefined : v }), replace: true })}>
          <SelectTrigger size="sm" className="h-7 w-44 rounded-md text-[12px]" aria-label="Service for every panel">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL} className="text-[12.5px]">All services</SelectItem>
            {(services.data?.services ?? []).map((s) => (
              <SelectItem key={s.service} value={s.service} className="text-[12.5px]">
                <ServiceName name={s.service} />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canEdit && (
          <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setEditing(newPanel())}>
            <Plus className="size-3.5" /> Add panel
          </Button>
        )}
        {canEdit && (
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
        )}
        <TimeRangePicker />
      </PageBar>

      <div className="p-4">
        {panels.length === 0 ? (
          <Panel>
            <Empty icon={<LayoutDashboard className="size-5" />} title="This dashboard is empty">
              <span className="flex flex-col items-center gap-3">
                Add a panel for any metric: a line chart, a single number or a table.
                {canEdit && <Button size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setEditing(newPanel())}><Plus className="size-3.5" /> Add panel</Button>}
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
                    canEdit && <PanelMenu
                      onEdit={() => setEditing(p)}
                      onDuplicate={() => setPanels([...panels.slice(0, i + 1), { ...p, id: panelId() }, ...panels.slice(i + 1)])}
                      onAlert={canAlert ? () => navigate({ to: '/alerts', search: { create: true, query: p.query, name: p.title || undefined } }) : undefined}
                      onMove={i > 0 || i < panels.length - 1 ? (by) => move(i, by) : undefined}
                      first={i === 0}
                      last={i === panels.length - 1}
                      onRemove={() => setPanels(panels.filter((x) => x.id !== p.id))}
                    />
                  }
                >
                  <MetricView query={forService(p.query, search.service)} view={p.view} range={range} height={p.width <= 4 ? 160 : 200} />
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

const ALL = '__all'

/** A panel's query narrowed to one service, for the dashboard-wide service filter. */
function forService(q: PanelQuery, service: string | undefined): PanelQuery {
  if (!service) return q
  if (q.source === 'metrics') return { ...q, where: [...(q.where ?? []).filter((w) => !w.startsWith('service:')), `service:${service}`] }
  return { ...q, service: [service] }
}

function PanelMenu({
  onEdit,
  onDuplicate,
  onAlert,
  onMove,
  first,
  last,
  onRemove,
}: { onEdit: () => void; onDuplicate: () => void; onAlert?: () => void; onMove?: (by: number) => void; first: boolean; last: boolean; onRemove: () => void }) {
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
        {onAlert && <DropdownMenuItem className="text-[12.5px]" onSelect={onAlert}><BellRing /> Create alert</DropdownMenuItem>}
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
  const ready = isReady(q)

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{creating ? 'Add panel' : 'Edit panel'}</DialogTitle>
          <DialogDescription>A metric, requests and latency from traces, or a count of logs. The preview uses the dashboard's time range.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <QueryEditor query={q} range={range} onChange={setQuery} />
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

