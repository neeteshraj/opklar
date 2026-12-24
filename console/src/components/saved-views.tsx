// Named searches on a page, shared with everyone in the project.
import { useQueryClient } from '@tanstack/react-query'
import { Bookmark, Trash2 } from '@/components/icons'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'
import { useCan } from '@/lib/session'

type Page = 'logs' | 'traces' | 'exceptions'
type View = { id: string; name: string; search: Record<string, unknown> }

export function SavedViews({ page, search, apply }: { page: Page; search: Record<string, unknown>; apply: (search: Record<string, unknown>) => void }) {
  const queryClient = useQueryClient()
  const canEdit = useCan('views:write')
  const views = useApi<{ views: View[] }>('/v1/views', { page })
  const [name, setName] = useState('')
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['/v1/views'] })
  // Only what narrows the search is saved; a view about live tail or one open row would surprise.
  const saved = Object.fromEntries(Object.entries(search).filter(([k, v]) => v !== undefined && !['live', 'span'].includes(k)))
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    await api('/v1/views', {}, { method: 'POST', body: { page, name, search: saved } }).then(
      () => toast.success(`Saved "${name}" for everyone in this project`),
      (err: Error) => toast.error(err.message),
    )
    setName('')
    refresh()
  }
  const list = views.data?.views ?? []
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          <Bookmark /> Views{list.length > 0 && <span className="num font-normal text-muted-foreground">{list.length}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Saved views, shared with the project</DropdownMenuLabel>
        {list.length === 0 && <div className="px-2.5 pb-1.5 text-sm text-muted-foreground">{canEdit ? 'None yet: set the filters, then save them here.' : 'None yet.'}</div>}
        {list.map((v) => (
          <DropdownMenuItem key={v.id} className="group" onSelect={() => apply(v.search)}>
            <span className="flex-1 truncate">{v.name}</span>
            {canEdit && <button
              type="button"
              aria-label={`Delete ${v.name}`}
              className="invisible -my-1 grid size-7 place-items-center rounded-md text-muted-foreground group-hover:visible group-focus:visible hover:text-error"
              onClick={(e) => {
                e.stopPropagation()
                api(`/v1/views/${v.id}`, {}, { method: 'DELETE' }).then(refresh, (err: Error) => toast.error(err.message))
              }}
            >
              <Trash2 />
            </button>}
          </DropdownMenuItem>
        ))}
        {canEdit && <DropdownMenuSeparator />}
        {canEdit && <form onSubmit={save} className="flex gap-2 px-1 pb-1" onKeyDown={(e) => e.stopPropagation()}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this view" maxLength={100} aria-label="View name" className="h-8 text-sm" />
          <Button type="submit" size="sm" disabled={!name.trim()}>
            Save
          </Button>
        </form>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
