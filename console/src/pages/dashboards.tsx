import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { ArrowLeft, BellRing, Braces, Copy, Download, FileUp, GripVertical, LayoutDashboard, MoreHorizontal, MoveLeft, MoveRight, Pencil, Plus, Trash2, X } from '@/components/icons'
import { DashboardJsonDialog } from '@/components/dashboard-json'
import { download, toJson } from '@/lib/dashboard-json'
import { type CSSProperties, type ReactNode, useRef, useState } from 'react'
import { toast } from 'sonner'
import { panelId } from '@/components/add-to-dashboard'
import { Empty, ErrorBox, Loading, Panel, Segmented, ServiceName } from '@/components/kit'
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
import { api, type Dashboard, type DashboardPanel, type DashboardSummary, type DashboardVariable, type PanelQuery, type PanelView, type PanelWidth, queryKeyOf, useApi } from '@/lib/api'
import { useCan } from '@/lib/session'
import { cn } from '@/lib/utils'
import { ago, compact } from '@/lib/format'

export function DashboardsPage() {
  const list = useApi<{ dashboards: DashboardSummary[] }>('/v1/dashboards')
  const navigate = useNavigate()
  const search = useSearch({ from: '/dashboards' })
  const canEdit = useCan('dashboards:write')
  const [importing, setImporting] = useState(false)
  const create = async (from?: (typeof TEMPLATES)[number]) => {
    const body = from ? { title: from.title, description: from.description, variables: from.variables ?? [], panels: from.panels.map((p) => ({ ...p, id: panelId() })) } : { title: 'Untitled dashboard', panels: [] }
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
        {canEdit && (
          <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setImporting(true)}>
            <FileUp className="size-3.5" /> Import JSON
          </Button>
        )}
      </PageBar>
      {importing && (
        <DashboardJsonDialog
          initial={toJson({ title: 'Imported dashboard', description: '', panels: [] })}
          title="Import a dashboard"
          description="Paste a dashboard's JSON, or open a file exported from Opklar. It becomes a new dashboard in this project."
          saveLabel="Create dashboard"
          onClose={() => setImporting(false)}
          onSave={async (body) => {
            const d = await api<Dashboard>('/v1/dashboards', {}, { method: 'POST', body })
            setImporting(false)
            navigate({ to: '/dashboards/$id', params: { id: d.id }, search: { range: search.range } })
          }}
        />
      )}
      <div className="grid gap-3 p-4">
        <ErrorBox error={list.error} />
        {canEdit && (
        <section aria-label="Templates" className="grid gap-2">
          <h2 className="text-[11px] font-medium tracking-wide text-faint uppercase">Start from a template</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {TEMPLATES.map((t) => (
              <button
                type="button"
                key={t.key}
                onClick={() => create(t).catch((e: Error) => toast.error(e.message))}
                className="group flex flex-col overflow-hidden rounded-lg border border-dashed bg-card text-left transition-colors hover:border-solid hover:border-primary/50"
              >
                <div className="h-[96px] overflow-hidden border-b border-dashed bg-panel p-2.5 group-hover:border-solid" aria-hidden>
                  <Miniature panels={t.panels.map((p, k) => ({ ...p, id: String(k) }))} />
                </div>
                <div className="grid gap-1 p-3">
                  <span className="flex items-center gap-2 text-[13px] font-medium group-hover:text-primary">
                    {t.title}
                    <span className="ml-auto flex items-center gap-1 text-[11px] font-normal text-faint group-hover:text-primary">
                      <Plus className="size-3" /> {t.panels.length}
                    </span>
                  </span>
                  <span className="line-clamp-2 text-[12px] text-muted-foreground">{t.description}</span>
                </div>
              </button>
            ))}
          </div>
        </section>
        )}
        {list.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-busy aria-label="Loading dashboards">
            {[0, 1, 2].map((i) => (
              <div key={i} className="placeholder h-[230px] rounded-lg" />
            ))}
          </div>
        ) : (list.data?.dashboards.length ?? 0) === 0 ? (
          <Panel>
            <Empty icon={<LayoutDashboard className="size-5" />} title="No dashboards yet">
              {canEdit ? 'Start from a template above, create an empty one, or use Add to dashboard on any chart.' : 'Editors and admins of this project can create them.'}
            </Empty>
          </Panel>
        ) : (
          <section aria-label="Dashboards" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {[...(list.data?.dashboards ?? [])]
              .sort((x, y) => x.title.localeCompare(y.title))
              .map((d) => (
                <DashboardCard key={d.id} dashboard={d} range={search.range} />
              ))}
          </section>
        )}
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
  const [json, setJson] = useState(false)
  // Moving a panel by its grip: which one is held, and where it would land (before or after which panel).
  const [dragged, setDragged] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null)
  const [armed, setArmed] = useState<string | null>(null)
  // Resizing by the right edge: the panel and the width it would take, snapped to the grid's widths.
  const [resizing, setResizing] = useState<{ id: string; width: PanelWidth } | null>(null)
  const grid = useRef<HTMLDivElement>(null)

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
  // The variables with a value chosen, as attribute filters for every panel.
  const filters = (d.variables ?? []).flatMap((v) => (search.vars?.[v.name] ? [{ key: v.key, value: search.vars[v.name]! }] : []))
  const setPanels = (p: DashboardPanel[]) => save({ ...d, panels: p })
  const move = (i: number, by: number) => {
    const p = [...panels]
    const [x] = p.splice(i, 1)
    p.splice(Math.max(0, Math.min(p.length, i + by)), 0, x!)
    setPanels(p)
  }
  const place = (id: string, target: string, after: boolean) => {
    if (id === target) return
    const rest = panels.filter((x) => x.id !== id)
    const at = rest.findIndex((x) => x.id === target) + (after ? 1 : 0)
    setPanels([...rest.slice(0, at), panels.find((x) => x.id === id)!, ...rest.slice(at)])
  }
  const startResize = (e: React.PointerEvent, p: DashboardPanel) => {
    e.preventDefault()
    const column = (grid.current?.clientWidth ?? 1200) / 12
    const startX = e.clientX
    const snap = (cols: number) => WIDTHS.map((w) => Number(w.value) as PanelWidth).reduce((a, b) => (Math.abs(b - cols) < Math.abs(a - cols) ? b : a))
    let width = p.width
    const move = (ev: PointerEvent) => {
      width = snap(p.width + (ev.clientX - startX) / column)
      setResizing({ id: p.id, width })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setResizing(null)
      if (width !== p.width) setPanels(panels.map((x) => (x.id === p.id ? { ...x, width } : x)))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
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
            <DropdownMenuItem className="text-[12.5px]" onSelect={() => setJson(true)}><Braces /> Edit as JSON</DropdownMenuItem>
            <DropdownMenuItem className="text-[12.5px]" onSelect={() => download(d.title, toJson(d))}><Download /> Download JSON</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" className="text-[12.5px]" onSelect={() => setDeleting(true)}><Trash2 /> Delete dashboard</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        )}
        <TimeRangePicker />
      </PageBar>
      <FilterStrip
        dashboard={d}
        service={search.service}
        values={search.vars ?? {}}
        services={(services.data?.services ?? []).map((s) => s.service)}
        range={range}
        canEdit={canEdit}
        onService={(v) => navigate({ to: '/dashboards/$id', params: { id }, search: (s) => ({ ...s, service: v }), replace: true })}
        onValue={(name, v) => navigate({ to: '/dashboards/$id', params: { id }, search: ((s: { vars?: Record<string, string> }) => ({ ...s, vars: Object.fromEntries(Object.entries({ ...(s.vars ?? {}), [name]: v }).filter(([, x]) => x)) as Record<string, string> })) as never, replace: true })}
        onVariables={(variables) => save({ ...d, variables })}
      />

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
          <div ref={grid} className="grid grid-cols-12 gap-3">
            {panels.map((p, i) => (
              <section
                key={p.id}
                aria-label={p.title || queryLabel(p.query)}
                draggable={armed === p.id}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', p.id)
                  setDragged(p.id)
                }}
                onDragEnd={() => {
                  setDragged(null)
                  setDrop(null)
                  setArmed(null)
                }}
                onDragOver={(e) => {
                  if (!dragged || dragged === p.id) return
                  e.preventDefault()
                  const box = e.currentTarget.getBoundingClientRect()
                  const after = e.clientX > box.left + box.width / 2
                  if (drop?.id !== p.id || drop.after !== after) setDrop({ id: p.id, after })
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  if (dragged && drop) place(dragged, drop.id, drop.after)
                  setDrop(null)
                }}
                className={cn(
                  'relative col-span-12 min-w-0 transition-opacity lg:col-span-(--w)',
                  dragged === p.id && 'opacity-40',
                  // Where the held panel would land: a bar on that side of this one.
                  drop?.id === p.id && (drop.after ? 'after:absolute after:inset-y-0 after:-right-2 after:w-0.5 after:rounded-full after:bg-primary' : 'before:absolute before:inset-y-0 before:-left-2 before:w-0.5 before:rounded-full before:bg-primary'),
                )}
                style={{ '--w': resizing?.id === p.id ? resizing.width : p.width } as CSSProperties}
              >
                <Panel
                  className={cn('h-full', resizing?.id === p.id && 'border-primary/60')}
                  bodyClassName="p-3"
                  title={
                    <span className="flex min-w-0 items-center gap-1.5">
                      {canEdit && (
                        <span
                          role="button"
                          tabIndex={-1}
                          aria-label={`Drag to move ${p.title || 'this panel'}`}
                          title="Drag to move"
                          className="-ml-1 grid size-5 shrink-0 cursor-grab place-items-center rounded-[3px] text-faint hover:bg-secondary hover:text-foreground active:cursor-grabbing"
                          onPointerDown={() => setArmed(p.id)}
                          onPointerUp={() => setArmed(null)}
                        >
                          <GripVertical className="size-3.5" />
                        </span>
                      )}
                      <span className="truncate">{p.title || queryLabel(p.query)}</span>
                      {resizing?.id === p.id && <span className="num ml-1 shrink-0 text-[11px] text-primary">{resizing.width}/12</span>}
                    </span>
                  }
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
                  <MetricView query={narrow(p.query, search.service, filters)} view={p.view} range={range} height={p.width <= 4 ? 160 : 200} />
                </Panel>
                {canEdit && (
                  <span
                    aria-hidden="true"
                    title="Drag to resize"
                    onPointerDown={(e) => startResize(e, p)}
                    className="absolute inset-y-2 -right-1.5 hidden w-3 cursor-col-resize rounded-full lg:block after:absolute after:inset-y-1/3 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded-full after:bg-foreground/15 hover:after:bg-primary"
                  />
                )}
              </section>
            ))}
          </div>
        )}
      </div>

      {json && (
        <DashboardJsonDialog
          initial={toJson(d)}
          title={`Edit ${d.title} as JSON`}
          description="Title, description and panels: each panel's title, view, width (3, 4, 6, 8 or 12 of 12 columns) and query. Saving replaces the dashboard for everyone in the project."
          saveLabel="Save"
          onClose={() => setJson(false)}
          onSave={async (body) => {
            const next = await api<Dashboard>(path, {}, { method: 'PUT', body: { ...d, ...body } })
            queryClient.setQueryData(queryKeyOf(path), next)
            await queryClient.invalidateQueries({ queryKey: ['/v1/dashboards'] })
            setJson(false)
            toast.success('Dashboard saved')
          }}
        />
      )}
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

/**
 * A panel's query narrowed by the dashboard's filters: the service, then each variable with a value chosen.
 * Metrics, traces and logs match the attribute on the record or its resource; exceptions have no attribute
 * filter, so only the service narrows them.
 */
function narrow(q: PanelQuery, service: string | undefined, filters: { key: string; value: string }[]): PanelQuery {
  // Web vitals come from browsers, not services: a dashboard's service and attribute filters do not apply.
  if (q.source === 'vitals') return q
  // Uptime checks are chosen by check or tag, not by service.
  if (q.source === 'uptime') return q
  // Clicks happen on pages, not in services.
  if (q.source === 'replays') return q
  // A profile query is of one service: the dashboard's service, when it has one, takes its place.
  if (q.source === 'profiles') return service ? { ...q, service } : q
  let out = q
  const services = [service, ...filters.filter((f) => f.key === 'service' || f.key === 'service.name').map((f) => f.value)].filter(Boolean) as string[]
  if (services.length) {
    const one = services.at(-1)!
    out = out.source === 'metrics' ? { ...out, where: [...(out.where ?? []).filter((w) => !w.startsWith('service:')), `service:${one}`] } : { ...out, service: [one] }
  }
  const rest = filters.filter((f) => f.key !== 'service' && f.key !== 'service.name').map((f) => `${f.key}:${f.value}`)
  if (rest.length && out.source !== 'exceptions') out = { ...out, where: [...(out.where ?? []).filter((w) => !rest.some((r) => r.split(':')[0] === w.split(':')[0])), ...rest].slice(0, 10) }
  return out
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
  { value: 'bar', label: 'Bars' },
  { value: 'stat', label: 'Number' },
  { value: 'pie', label: 'Donut' },
  { value: 'toplist', label: 'Top list' },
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


/** A dashboard as a card: a miniature of its panels as they are laid out, its name and what it is for. */
function DashboardCard({ dashboard: d, range }: { dashboard: DashboardSummary; range?: string }) {
  const full = useApi<Dashboard>(`/v1/dashboards/${d.id}`, {}, { staleTime: 60_000 })
  return (
    <Link
      to="/dashboards/$id"
      params={{ id: d.id }}
      search={{ range } as never}
      className="group flex flex-col overflow-hidden rounded-lg border bg-card outline-none transition-colors hover:border-input focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="h-[132px] overflow-hidden border-b bg-panel p-3" aria-hidden>
        {full.data ? <Miniature panels={full.data.panels} /> : <div className="placeholder h-full rounded-md" />}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3.5">
        <span className="text-[13.5px] font-medium group-hover:text-primary">{d.title}</span>
        <span className="line-clamp-2 text-[12px] text-muted-foreground">{d.description || 'No description.'}</span>
        <span className="num mt-auto pt-2 text-[11px] text-faint">
          {d.panels} panel{d.panels === 1 ? '' : 's'} · updated {ago(d.updated_at)}
        </span>
      </div>
    </Link>
  )
}

// Curves for the miniature's line panels: a few shapes, picked by position so the picture stays put.
const CURVES = ['M0 14 C 8 12, 14 6, 22 9 S 36 4, 44 7 S 56 11, 64 5', 'M0 10 C 10 12, 16 4, 26 8 S 40 13, 48 6 S 58 3, 64 8', 'M0 6 C 12 8, 18 13, 28 10 S 42 4, 50 9 S 58 12, 64 10']

function Miniature({ panels }: { panels: DashboardPanel[] }) {
  if (panels.length === 0) return <div className="grid h-full place-items-center text-[11px] text-faint">empty</div>
  return (
    <div className="grid grid-cols-12 gap-1.5">
      {panels.slice(0, 9).map((p, i) => (
        <div key={p.id} className="rounded-[4px] border bg-card p-1.5" style={{ gridColumn: `span ${p.width} / span ${p.width}` }}>
          <div className="mb-1 h-[3px] w-1/2 rounded-full bg-foreground/15" />
          {p.view === 'stat' ? (
            <div className="h-[18px] w-2/3 rounded-[2px] bg-foreground/25" />
          ) : p.view === 'pie' ? (
            <svg viewBox="0 0 20 20" className="h-[22px] w-full">
              <circle cx="10" cy="10" r="6" fill="none" stroke={`var(--s${(i % 5) + 1})`} strokeWidth="3" strokeDasharray="24 14" />
              <circle cx="10" cy="10" r="6" fill="none" stroke="var(--s2)" strokeWidth="3" strokeDasharray="10 28" strokeDashoffset="-24" />
            </svg>
          ) : p.view === 'bar' ? (
            <div className="flex h-[22px] items-end gap-[2px]">
              {[5, 8, 6, 10, 7, 12, 9, 11, 8, 13].map((h, k) => (
                <div key={k} className="flex-1 rounded-[1px]" style={{ height: `${h * 7}%`, background: `var(--s${(i % 5) + 1})` }} />
              ))}
            </div>
          ) : p.view === 'toplist' || p.view === 'table' ? (
            <div className="grid gap-[3px] pt-0.5">
              {[0, 1, 2, 3].map((r) => (
                <div key={r} className="h-[3px] rounded-full bg-foreground/12" style={{ width: `${90 - r * 12}%` }} />
              ))}
            </div>
          ) : (
            <svg viewBox="0 0 64 16" preserveAspectRatio="none" className="h-[22px] w-full">
              <path d={CURVES[i % CURVES.length]} fill="none" stroke={`var(--s${(i % 5) + 1})`} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
            </svg>
          )}
        </div>
      ))}
    </div>
  )
}

const KEYS = [
  ['deployment.environment.name', 'Environment'],
  ['k8s.namespace.name', 'Namespace'],
  ['k8s.cluster.name', 'Cluster'],
  ['host.name', 'Host'],
  ['service.version', 'Version'],
  ['cloud.region', 'Region'],
] as const

/** The dashboard's filters: the service, and each variable, every one narrowing every panel. */
function FilterStrip({ dashboard: d, service, values, services, range, canEdit, onService, onValue, onVariables }: {
  dashboard: Dashboard
  service?: string
  values: Record<string, string>
  services: string[]
  range: { from: number; to: number }
  canEdit: boolean
  onService: (v: string | undefined) => void
  onValue: (name: string, v: string | undefined) => void
  onVariables: (v: DashboardVariable[]) => void
}) {
  const [adding, setAdding] = useState(false)
  const variables = d.variables ?? []
  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
      <FilterSelect label="Service" value={service} options={services.map((s) => ({ value: s }))} onChange={onService} render={(v) => <ServiceName name={v} />} />
      {variables.map((v) => (
        <VariableSelect key={v.name} variable={v} value={values[v.name]} range={range} onChange={(x) => onValue(v.name, x)} onRemove={canEdit ? () => onVariables(variables.filter((x) => x.name !== v.name)) : undefined} />
      ))}
      {canEdit && variables.length < 8 && (
        <button type="button" onClick={() => setAdding(true)} className="flex h-7 items-center gap-1 rounded-md border border-dashed px-2.5 text-[12px] text-muted-foreground hover:text-foreground">
          <Plus className="size-3.5" /> Variable
        </button>
      )}
      {adding && <AddVariable taken={variables.map((v) => v.name)} onClose={() => setAdding(false)} onAdd={(v) => onVariables([...variables, v])} />}
    </div>
  )
}

function VariableSelect({ variable: v, value, range, onChange, onRemove }: { variable: DashboardVariable; value?: string; range: { from: number; to: number }; onChange: (v: string | undefined) => void; onRemove?: () => void }) {
  const options = useApi<{ values: { value: string; count: number }[] }>('/v1/attributes/values', { key: v.key, from: iso(range.from), to: iso(range.to) }, { staleTime: 60_000 })
  return (
    <span className="group inline-flex items-center">
      <FilterSelect label={v.label} value={value} options={(options.data?.values ?? []).map((o) => ({ value: o.value, hint: compact(o.count) }))} onChange={onChange} title={v.key} loading={options.isLoading} />
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove the ${v.label} variable`} className="ml-0.5 grid size-6 place-items-center rounded-md text-faint opacity-0 group-hover:opacity-100 hover:bg-secondary hover:text-error focus-visible:opacity-100">
          <X className="size-3" />
        </button>
      )}
    </span>
  )
}

function FilterSelect({ label, value, options, onChange, render, title, loading }: { label: string; value?: string; options: { value: string; hint?: string }[]; onChange: (v: string | undefined) => void; render?: (v: string) => ReactNode; title?: string; loading?: boolean }) {
  return (
    <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? undefined : v)}>
      <SelectTrigger size="sm" title={title} className={cn('h-7 max-w-72 gap-1.5 rounded-md text-[12px]', value && 'border-primary/50 bg-accent/50')} aria-label={label}>
        <span className="text-muted-foreground">{label}</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL} className="text-[12.5px]">All</SelectItem>
        {loading && <div className="px-2 py-1.5 text-[12px] text-faint">Loading values…</div>}
        {!loading && options.length === 0 && <div className="px-2 py-1.5 text-[12px] text-faint">No values in this range</div>}
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value} className="text-[12.5px]">
            <span className="flex w-full items-center gap-3">
              {render ? render(o.value) : o.value}
              {o.hint && <span className="num ml-auto text-[11px] text-faint">{o.hint}</span>}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function AddVariable({ taken, onClose, onAdd }: { taken: string[]; onClose: () => void; onAdd: (v: DashboardVariable) => void }) {
  const [label, setLabel] = useState('')
  const [key, setKey] = useState('')
  const name = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'v_$1').slice(0, 32) || 'var'
  const unique = taken.includes(name) ? `${name}_${taken.length + 1}` : name
  const valid = label.trim() && /^[A-Za-z0-9_.\-/]{1,128}$/.test(key)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a variable</DialogTitle>
          <DialogDescription>A dropdown that narrows every panel to one value of an attribute, such as an environment or a namespace.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-1.5">
            {KEYS.map(([k, l]) => (
              <button key={k} type="button" onClick={() => { setKey(k); setLabel(l) }} className={cn('h-6 rounded-full border px-2.5 text-[11.5px] text-muted-foreground hover:text-foreground', key === k && 'border-primary/60 bg-accent/60 text-foreground')}>
                {l}
              </button>
            ))}
          </div>
          <label className="grid gap-1.5">
            <span className="text-[12.5px] font-medium">Label</span>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Environment" className="h-8" maxLength={60} />
          </label>
          <label className="grid gap-1.5">
            <span className="text-[12.5px] font-medium">Attribute key</span>
            <Input value={key} onChange={(e) => setKey(e.target.value.trim())} placeholder="deployment.environment.name" className="num h-8" maxLength={128} />
            <span className="text-[11.5px] text-faint">Matched on records and their resources: any OpenTelemetry attribute.</span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={!valid} onClick={() => { onAdd({ name: unique, label: label.trim(), key }); onClose() }}>Add variable</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
