import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { LayoutDashboard, Plus } from '@/components/icons'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api, type Dashboard, type DashboardPanel, type DashboardSummary, queryKeyOf, useApi } from '@/lib/api'
import { useCan } from '@/lib/session'

export const panelId = () => crypto.randomUUID().slice(0, 8)

/** Saves a query as a new panel on an existing or a new dashboard. */
export function AddToDashboard({ panel }: { panel: Omit<DashboardPanel, 'id'> }) {
  const list = useApi<{ dashboards: DashboardSummary[] }>('/v1/dashboards')
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const canEdit = useCan('dashboards:write')
  const done = (d: Dashboard) => {
    queryClient.invalidateQueries({ queryKey: ['/v1/dashboards'] })
    queryClient.setQueryData(queryKeyOf(`/v1/dashboards/${d.id}`), d)
    toast.success(`Added to ${d.title}`, { action: { label: 'Open', onClick: () => navigate({ to: '/dashboards/$id', params: { id: d.id } }) } })
  }
  const addTo = async (id: string) => {
    const d = await api<Dashboard>(`/v1/dashboards/${id}`)
    done(await api<Dashboard>(`/v1/dashboards/${id}`, {}, { method: 'PUT', body: { ...d, panels: [...d.panels, { ...panel, id: panelId() }] } }))
  }
  const create = async () => done(await api<Dashboard>('/v1/dashboards', {}, { method: 'POST', body: { title: 'Untitled dashboard', panels: [{ ...panel, id: panelId() }] } }))
  const run = (work: Promise<void>) => work.catch((err: Error) => toast.error(err.message))

  if (!canEdit) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm"><LayoutDashboard /> Add to dashboard</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-64">
        {!!list.data?.dashboards.length && (
          <>
            <DropdownMenuLabel>As a panel on</DropdownMenuLabel>
            {list.data.dashboards.map((d) => (
              <DropdownMenuItem key={d.id} onSelect={() => run(addTo(d.id))}>
                <span className="flex-1 truncate">{d.title}</span>
                <span className="num text-xs text-muted-foreground">{d.panels} {d.panels === 1 ? 'panel' : 'panels'}</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={() => run(create())}><Plus /> New dashboard</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
