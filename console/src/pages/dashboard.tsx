import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { type CSSProperties, useRef, useState } from 'react'
import { toast } from 'sonner'
import { panelId } from '@/components/add-to-dashboard'
import { confirmed } from '@/components/confirm'
import { DashboardJsonDialog } from '@/components/dashboard-json'
import { PanelBody, PanelName, TILE } from '@/components/dashboard-panel'
import { nameOf, narrow, placed, snap, WIDTHS } from '@/components/dashboard-rules'
import { Variables } from '@/components/dashboard-variables'
import { FilterBar, FilterMenu } from '@/components/filters'
import { BellRing, Braces, Copy, Download, GripVertical, LayoutDashboard, MoreHorizontal, MoveLeft, MoveRight, Pencil, Plus, SlidersHorizontal, Trash2 } from '@/components/icons'
import { Empty, ErrorBox } from '@/components/kit'
import { PanelDialog } from '@/components/panel-dialog'
import { whyEmpty } from '@/components/query-fields'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api, type Dashboard, type DashboardPanel, type DashboardVariable, type PanelWidth, queryKeyOf, type ServiceSummary, useApi } from '@/lib/api'
import { download, toJson } from '@/lib/dashboard-json'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

export function DashboardPage() {
  const { id } = useParams({ from: '/dashboards/$id' })
  // Never the one before while this one loads: a change would be saved to the wrong one.
  const { data, error } = useApi<Dashboard>(`/v1/dashboards/${id}`, {}, { placeholderData: undefined })
  if (data) return <Board key={id} dashboard={data} />
  return (
    <>
      <PageBar title="Dashboard"><TimeRangePicker /></PageBar>
      <div className="page">
        {error ? (
          <ErrorBox error={error} />
        ) : (
          <div className="@container">
            <div className={GRID} aria-busy aria-label="Loading the dashboard">
              {[0, 1, 2, 3].map((i) => <div key={i} className="placeholder col-span-6 h-26 rounded-xl @4xl:col-span-3" />)}
              <div className="placeholder col-span-12 h-84 rounded-xl @4xl:col-span-8" />
              <div className="placeholder col-span-12 h-84 rounded-xl @4xl:col-span-4" />
            </div>
          </div>
        )}
      </div>
    </>
  )
}

const GRID = 'grid grid-cols-12 gap-3.5'
const UNTITLED = 'Untitled dashboard'
const newPanel = (): DashboardPanel => ({ id: panelId(), title: '', view: 'line', width: 6, query: { source: 'metrics', metric: '' } })
/** Where a panel that is being moved would land: before or after another, on its side, or above or below one as wide as the page. */
type Landing = { id: string; after: boolean; across: boolean }

function Board({ dashboard: d }: { dashboard: Dashboard }) {
  const { id, panels, variables = [] } = d
  const search = useSearch({ from: '/dashboards/$id' })
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const range = useTimeRange()
  const canEdit = useCan('dashboards:write')
  const canAlert = useCan('alerts:write')
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', { from: iso(range.from), to: iso(range.to) }, { staleTime: 60_000 })
  const [editing, setEditing] = useState<{ panel: DashboardPanel; page?: number } | null>(null)
  // A new one asks for its name first.
  const [renaming, setRenaming] = useState(canEdit && d.title === UNTITLED && !panels.length)
  const [asking, setAsking] = useState<'json' | 'variables' | null>(null)
  const [held, setHeld] = useState<string | null>(null)
  const [landing, setLanding] = useState<Landing | null>(null)
  const [resizing, setResizing] = useState<{ id: string; width: PanelWidth } | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const saving = useRef<Promise<unknown>>(Promise.resolve())

  const path = `/v1/dashboards/${id}`
  const key = queryKeyOf(path)
  // A change shows at once and is saved behind it, one after the other, so that the last one stays. What could not be
  // saved goes back to what the server has.
  const change = (to: (d: Dashboard) => Dashboard) => {
    const next = to(queryClient.getQueryData<Dashboard>(key) ?? d)
    void queryClient.cancelQueries({ queryKey: key })
    queryClient.setQueryData(key, next)
    saving.current = saving.current.then(() => api<Dashboard>(path, {}, { method: 'PUT', body: next })).then(
      () => queryClient.invalidateQueries({ queryKey: ['/v1/dashboards'] }),
      (e: Error) => {
        toast.error(`Not saved: ${e.message}`)
        queryClient.invalidateQueries({ queryKey: [path] })
      },
    )
  }
  const setPanels = (to: (p: DashboardPanel[]) => DashboardPanel[]) => change((d) => ({ ...d, panels: to(d.panels) }))
  const go = (to: { service?: string; vars?: Record<string, string> }) => navigate({ to: '/dashboards/$id', params: { id }, search: { ...search, ...to } as never, replace: true })
  const setVar = (name: string, value?: string) => {
    const { [name]: _, ...rest } = search.vars ?? {}
    const vars = value ? { ...rest, [name]: value } : rest
    go({ vars: Object.keys(vars).length ? vars : undefined })
  }
  const filters = variables.flatMap((v) => (search.vars?.[v.name] ? [{ key: v.key, value: search.vars[v.name]! }] : []))

  // With how wide the page is: the dialog shows the panel as wide as it will be.
  const edit = (panel: DashboardPanel) => setEditing({ panel, page: grid.current?.clientWidth })
  const move = (i: number, by: number) => setPanels((all) => placed(all, panels[i]!.id, panels[i + by]!.id, by > 0))
  const remove = (p: DashboardPanel, i: number) => {
    setPanels((all) => all.filter((x) => x.id !== p.id))
    toast(`Removed ${nameOf(p)}`, { action: { label: 'Undo', onClick: () => setPanels((all) => all.toSpliced(i, 0, p)) } })
  }
  const saved = (p: DashboardPanel) => {
    const known = panels.some((x) => x.id === p.id)
    setPanels((all) => (known ? all.map((x) => (x.id === p.id ? p : x)) : [...all, p]))
    setEditing(null)
    // A new one stands at the end, where one may not see it.
    if (!known) requestAnimationFrame(() => grid.current?.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }))
  }
  const deleteAll = async () => {
    if (!(await confirmed({ title: `Delete “${d.title}”?`, body: `It goes for everyone in this project${panels.length ? `, with its ${panels.length} ${panels.length === 1 ? 'panel' : 'panels'}` : ''}. The data it shows is kept.`, action: 'Delete' }))) return
    try {
      await api(path, {}, { method: 'DELETE' })
      queryClient.invalidateQueries({ queryKey: ['/v1/dashboards'] })
      navigate({ to: '/dashboards', search: { range: search.range } })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  /** The right edge follows the pointer from one width to the next, and the page with it. */
  const resize = (e: React.PointerEvent<HTMLElement>, p: DashboardPanel) => {
    const edge = e.currentTarget
    const [from, column] = [e.clientX, grid.current!.clientWidth / 12]
    let { width } = p
    edge.setPointerCapture(e.pointerId)
    setResizing({ id: p.id, width })
    edge.onpointermove = (at) => {
      width = snap(p.width + (at.clientX - from) / column)
      setResizing({ id: p.id, width })
    }
    edge.onlostpointercapture = () => {
      edge.onpointermove = edge.onlostpointercapture = null
      setResizing(null)
      if (width !== p.width) setPanels((all) => all.map((x) => (x.id === p.id ? { ...x, width } : x)))
    }
  }
  const over = (e: React.DragEvent<HTMLElement>, p: DashboardPanel) => {
    if (!held) return
    const box = e.currentTarget.getBoundingClientRect()
    const across = box.width > grid.current!.clientWidth * 0.9
    const after = across ? e.clientY > box.top + box.height / 2 : e.clientX > box.left + box.width / 2
    if (landing?.id !== p.id || landing.after !== after) setLanding({ id: p.id, after, across })
  }

  const add = canEdit && <Button size="sm" onClick={() => edit(newPanel())}><Plus /> Add panel</Button>
  return (
    <>
      <PageBar
        title={
          !canEdit ? d.title : renaming ? (
            <TitleInput value={d.title} onDone={(title) => { setRenaming(false); if (title && title !== d.title) change((d) => ({ ...d, title })) }} />
          ) : (
            <button type="button" title="Rename" className="max-w-full truncate rounded-md px-1.5 transition-colors hover:bg-fill" onClick={() => setRenaming(true)}>{d.title}</button>
          )
        }
        state={panels.length > 0 && `${panels.length} ${panels.length === 1 ? 'panel' : 'panels'}`}
      >
        {panels.length > 0 && add}
        {canEdit && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" size="icon-sm" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onSelect={() => setRenaming(true)}><Pencil /> Rename</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setAsking('variables')}><SlidersHorizontal /> Variables</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setAsking('json')}><Braces /> Edit as JSON</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => download(d.title, toJson(d))}><Download /> Download JSON</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => void deleteAll()}><Trash2 /> Delete dashboard</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <TimeRangePicker />
      </PageBar>

      <div className="page">
        {panels.length === 0 ? (
          <Empty icon={<LayoutDashboard />} title="Nothing on it yet">
            {canEdit ? 'A panel shows one thing: a metric, requests, logs or whatever else arrives, as a chart, a number or a table.' : 'Editors and admins of this project can add panels.'}
            {add && <div className="pt-6">{add}</div>}
          </Empty>
        ) : (
          <div className="@container/board grid grid-cols-[minmax(0,1fr)] gap-5">
            {d.description && <p className="max-w-[130ch] text-pretty text-muted-foreground">{d.description}</p>}
            <FilterBar>
              <FilterMenu single label="Service" options={services.data?.services.map((s) => ({ value: s.service, count: s.calls }))} value={search.service ? [search.service] : []} onChange={(v) => go({ service: v?.[0] })} empty={whyEmpty(services)} />
              {variables.map((v) => <VariablePill key={v.name} variable={v} value={search.vars?.[v.name]} range={range} onChange={(x) => setVar(v.name, x)} />)}
              {canEdit && variables.length < 8 && <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setAsking('variables')}><Plus /> Variable</Button>}
            </FilterBar>
            {/* It lands also where one lets go of it between two others, on the line itself. */}
            <div
              ref={grid}
              className={GRID}
              onDragOver={(e) => held && e.preventDefault()}
              onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setLanding(null)}
              onDrop={(e) => {
                e.preventDefault()
                if (held && landing && landing.id !== held) setPanels((all) => placed(all, held, landing.id, landing.after))
              }}
            >
              {panels.map((p, i) => {
                const query = narrow(p.query, search.service, filters)
                const width = resizing?.id === p.id ? resizing.width : p.width
                const land = held && held !== p.id && landing?.id === p.id ? landing : null
                return (
                  <section
                    key={p.id}
                    aria-label={nameOf(p)}
                    style={{ '--w': width } as CSSProperties}
                    onDragOver={(e) => over(e, p)}
                    className={cn(
                      TILE,
                      'transition-opacity @4xl:col-span-(--w)',
                      p.view === 'stat' && p.width === 3 ? 'col-span-6 max-sm:justify-between' : p.view === 'stat' && p.width === 4 ? 'col-span-12 @lg:col-span-4' : 'col-span-12',
                      held === p.id && 'opacity-40',
                      resizing?.id === p.id && 'ring-2 ring-foreground',
                      // Where the panel one holds would land: a line in the gap on that side of this one.
                      land && 'before:absolute before:rounded-full before:bg-foreground',
                      land && (land.across ? 'before:inset-x-0 before:h-[3px]' : 'before:inset-y-0 before:w-[3px]'),
                      land && (land.across ? (land.after ? 'before:-bottom-[8.5px]' : 'before:-top-[8.5px]') : land.after ? 'before:-right-[8.5px]' : 'before:-left-[8.5px]'),
                    )}
                  >
                    {canEdit ? (
                      <header
                        draggable
                        className="cursor-grab group-focus-within/tile:pr-16 group-hover/tile:pr-16 active:cursor-grabbing pointer-coarse:pr-8"
                        onDragStart={(e) => {
                          const tile = e.currentTarget.parentElement!
                          const box = tile.getBoundingClientRect()
                          e.dataTransfer.effectAllowed = 'move'
                          e.dataTransfer.setData('text/plain', p.id)
                          e.dataTransfer.setDragImage(tile, e.clientX - box.left, e.clientY - box.top)
                          setHeld(p.id)
                        }}
                        onDragEnd={() => {
                          setHeld(null)
                          setLanding(null)
                        }}
                      >
                        <PanelName note={query === p.query && (search.service || filters.length > 0) && 'not filtered'}>{nameOf(p)}</PanelName>
                        <span className="absolute top-3 right-3 flex items-center text-muted-foreground opacity-0 transition-opacity group-focus-within/tile:opacity-100 group-hover/tile:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100">
                          <GripVertical className="mx-1.5 pointer-coarse:hidden" />
                          <PanelMenu
                            name={nameOf(p)}
                            onEdit={() => edit(p)}
                            onDuplicate={() => setPanels((all) => all.toSpliced(i + 1, 0, { ...p, id: panelId() }))}
                            onAlert={canAlert ? () => navigate({ to: '/alerts', search: { create: true, query: p.query, name: p.title || undefined } }) : undefined}
                            onEarlier={i > 0 ? () => move(i, -1) : undefined}
                            onLater={i < panels.length - 1 ? () => move(i, 1) : undefined}
                            onRemove={() => remove(p, i)}
                          />
                        </span>
                      </header>
                    ) : (
                      <PanelName note={query === p.query && (search.service || filters.length > 0) && 'not filtered'}>{nameOf(p)}</PanelName>
                    )}
                    <PanelBody query={query} view={p.view} width={width} range={range} />
                    {canEdit && (
                      <span
                        aria-hidden
                        title="Drag to make it wider or narrower"
                        onPointerDown={(e) => resize(e, p)}
                        className={cn('absolute inset-y-0 -right-4 z-1 hidden w-[18px] cursor-col-resize touch-none select-none @4xl/board:block', 'after:absolute after:top-1/2 after:left-1/2 after:h-9 after:w-[3px] after:-translate-1/2 after:rounded-full after:bg-spark after:opacity-0 after:transition-opacity group-hover/tile:after:opacity-100 hover:after:bg-foreground', held && 'hidden!')}
                      >
                        {resizing?.id === p.id && <span className="absolute top-1/2 right-6 -translate-y-1/2 rounded-md bg-foreground px-2 py-1 text-xs font-medium whitespace-nowrap text-background">{WIDTHS.find(([w]) => w === width)![1]}</span>}
                      </span>
                    )}
                  </section>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {asking === 'json' && (
        <DashboardJsonDialog
          initial={toJson(d)}
          title={`Edit ${d.title} as JSON`}
          description="Saving replaces the dashboard for everyone in this project. A panel is 3, 4, 6, 8 or 12 of 12 columns wide."
          saveLabel="Save dashboard"
          onClose={() => setAsking(null)}
          onSave={async (body) => {
            queryClient.setQueryData(key, await api<Dashboard>(path, {}, { method: 'PUT', body: { ...d, ...body } }))
            await queryClient.invalidateQueries({ queryKey: ['/v1/dashboards'] })
            setAsking(null)
            toast.success('Dashboard saved')
          }}
        />
      )}
      {asking === 'variables' && <Variables variables={variables} onChange={(variables) => change((d) => ({ ...d, variables }))} onClose={() => setAsking(null)} />}
      {editing && <PanelDialog initial={editing.panel} creating={!panels.some((x) => x.id === editing.panel.id)} range={range} page={editing.page} onClose={() => setEditing(null)} onSave={saved} />}
    </>
  )
}

/** The title as a field, in its place: Enter or leaving it keeps the name, Escape does not. */
function TitleInput({ value, onDone }: { value: string; onDone: (title: string) => void }) {
  const [draft, setDraft] = useState(value)
  // A field that is taken away is also left: only the first word counts.
  const over = useRef(false)
  const done = (title: string) => {
    if (over.current) return
    over.current = true
    onDone(title.trim())
  }
  return (
    <input
      autoFocus
      aria-label="Name of the dashboard"
      value={draft}
      maxLength={200}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => done(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') done(draft)
        if (e.key === 'Escape') done(value)
      }}
      className="field-sizing-content max-w-full min-w-32 rounded-md bg-fill px-1.5"
    />
  )
}

/** A filter that belongs to this dashboard: one value of an attribute, from those that were sent. */
function VariablePill({ variable: v, value, range, onChange }: { variable: DashboardVariable; value?: string; range: { from: number; to: number }; onChange: (v?: string) => void }) {
  // The server looks through seven days at most for these: of a longer range, the latest.
  const values = useApi<{ values: { value: string; count: number }[] }>('/v1/attributes/values', { key: v.key, from: iso(Math.max(range.from, range.to - 7 * 86_400_000)), to: iso(range.to) }, { staleTime: 60_000 })
  return <FilterMenu single label={v.label} options={values.data?.values} value={value ? [value] : []} onChange={(x) => onChange(x?.[0])} empty={whyEmpty(values, `Nothing sent ${v.key} in this range`)} />
}

function PanelMenu({ name, onEdit, onDuplicate, onAlert, onEarlier, onLater, onRemove }: { name: string } & Record<'onEdit' | 'onDuplicate' | 'onRemove', () => void> & Partial<Record<'onAlert' | 'onEarlier' | 'onLater', () => void>>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" className="hover:bg-foreground/7 aria-expanded:bg-foreground/7" aria-label={`Change ${name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onSelect={onEdit}><Pencil /> Edit</DropdownMenuItem>
        <DropdownMenuItem onSelect={onDuplicate}><Copy /> Duplicate</DropdownMenuItem>
        {onAlert && <DropdownMenuItem onSelect={onAlert}><BellRing /> New alert</DropdownMenuItem>}
        {onEarlier && <DropdownMenuItem onSelect={onEarlier}><MoveLeft /> Move earlier</DropdownMenuItem>}
        {onLater && <DropdownMenuItem onSelect={onLater}><MoveRight /> Move later</DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onRemove}><Trash2 /> Remove</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
