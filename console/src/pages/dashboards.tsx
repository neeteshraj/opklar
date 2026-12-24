import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { panelId } from '@/components/add-to-dashboard'
import { DashboardJsonDialog } from '@/components/dashboard-json'
import { DashboardPicture } from '@/components/dashboard-picture'
import { FileUp, LayoutDashboard, MoreHorizontal, Plus } from '@/components/icons'
import { Empty, ErrorBox } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api, type Dashboard, type DashboardSummary, useApi } from '@/lib/api'
import { toJson } from '@/lib/dashboard-json'
import { TEMPLATES } from '@/lib/dashboard-templates'
import { ago } from '@/lib/format'
import { useCan } from '@/lib/session'

export { DashboardPage } from './dashboard'

const COLUMNS = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-x-7 gap-y-8'

/** The project's dashboards, and what a new one can start from. */
export function DashboardsPage() {
  const list = useApi<{ dashboards: DashboardSummary[] }>('/v1/dashboards')
  const { range } = useSearch({ from: '/dashboards' })
  const navigate = useNavigate()
  const canEdit = useCan('dashboards:write')
  const [importing, setImporting] = useState(false)
  const [starting, setStarting] = useState(false)
  const dashboards = [...(list.data?.dashboards ?? [])].sort((a, b) => a.title.localeCompare(b.title))
  const add = async (body: object) => {
    const { id } = await api<Dashboard>('/v1/dashboards', {}, { method: 'POST', body })
    navigate({ to: '/dashboards/$id', params: { id }, search: { range } })
  }
  const start = (body: object) => {
    setStarting(true)
    add(body).catch((e: Error) => {
      toast.error(e.message)
      setStarting(false)
    })
  }

  return (
    <>
      <PageBar title="Dashboards" state={dashboards.length > 0 && `${dashboards.length} in this project`}>
        {canEdit && (
          <>
            <Button size="sm" disabled={starting} onClick={() => start({ title: 'Untitled dashboard', panels: [] })}><Plus /> New dashboard</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="icon-sm" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setImporting(true)}><FileUp /> Import JSON</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </PageBar>
      <div className="page">
        <ErrorBox error={list.error} />
        {list.isLoading && (
          <div className={COLUMNS} aria-busy aria-label="Loading dashboards">
            {[0, 1, 2].map((i) => <div key={i} className="grid gap-3"><div className="placeholder h-44 rounded-xl" /><div className="placeholder h-3.5 w-36 rounded-full" /></div>)}
          </div>
        )}
        {list.data &&
          (dashboards.length ? (
            <section aria-label="Dashboards" className={COLUMNS}>
              {dashboards.map((d) => <DashboardCard key={d.id} dashboard={d} range={range} />)}
            </section>
          ) : canEdit ? (
            <Empty slim title="No dashboards yet">Start from one of these, make an empty one, or press “Add to dashboard” beside any metric.</Empty>
          ) : (
            <Empty icon={<LayoutDashboard />} title="No dashboards yet">Editors and admins of this project can make them.</Empty>
          ))}
        {canEdit && (
          <section aria-label="Templates">
            <h2 className="pb-5 text-lg font-semibold tracking-[-0.012em]">Start from a template</h2>
            <div className={COLUMNS}>
              {TEMPLATES.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  disabled={starting}
                  onClick={() => start({ title: t.title, description: t.description, variables: t.variables ?? [], panels: t.panels.map((p) => ({ ...p, id: panelId() })) })}
                  className="group flex items-start gap-4 text-left disabled:opacity-60"
                >
                  <DashboardPicture panels={t.panels} className="h-[4.75rem] w-28 shrink-0 gap-[3px] rounded-lg p-2 transition-colors group-hover:bg-fill *:gap-[3px]" />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{t.title}</span>
                    <span className="line-clamp-3 text-sm text-pretty text-muted-foreground">{t.description}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
      {importing && (
        <DashboardJsonDialog
          initial={toJson({ title: 'Imported dashboard', description: '', panels: [] })}
          title="Import a dashboard"
          description="Paste a dashboard's JSON, or open a file. It becomes a new dashboard in this project."
          saveLabel="Import dashboard"
          onClose={() => setImporting(false)}
          onSave={add}
        />
      )}
    </>
  )
}

/** One dashboard: how it is laid out, its name, and how many panels it has. */
function DashboardCard({ dashboard: d, range }: { dashboard: DashboardSummary; range?: string }) {
  const full = useApi<Dashboard>(`/v1/dashboards/${d.id}`, {}, { staleTime: 60_000 })
  return (
    <Link to="/dashboards/$id" params={{ id: d.id }} search={{ range } as never} title={d.description || undefined} className="group grid grid-cols-[minmax(0,1fr)] content-start rounded-xl">
      {full.isLoading ? <span className="placeholder h-44 rounded-xl" /> : <DashboardPicture panels={full.data?.panels ?? []} className="h-44 transition-colors group-hover:bg-fill" />}
      <span className="truncate pt-3 font-semibold">{d.title}</span>
      <span className="num text-muted-foreground">{d.panels} {d.panels === 1 ? 'panel' : 'panels'}, changed {ago(d.updated_at)}</span>
    </Link>
  )
}
