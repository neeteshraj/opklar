// The setup history: who changed which alert rule, check, dashboard, SLO, status page or on-call schedule or
// route, and what changed, field by field. For the whole project (Settings) or one item (its page).
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api, useApi } from '@/lib/api'
import { brief, fieldChanges } from '@/lib/diff'
import { ago, clock } from '@/lib/format'
import { cn } from '@/lib/utils'

export type Change = { at: string; kind: string; item_id: string; name: string; actor: string; action: 'created' | 'changed' | 'deleted'; before: unknown; after: unknown }
type Page = { changes: Change[]; next: string | null }

export const KIND_LABEL: Record<string, string> = { alert_rule: 'alert rule', schedule: 'schedule', route: 'route', uptime_check: 'uptime check', dashboard: 'dashboard', slo: 'SLO', status_page: 'status page' }

/** Changes newest first, `limit` at a time; of one kind or one item when given. */
export function ChangeList({ kind, id, limit = 20, showName = true }: { kind?: string; id?: string; limit?: number; showName?: boolean }) {
  const first = useApi<Page>('/v1/history', { kind, id, limit })
  const [more, setMore] = useState<Page[]>([])
  const pages = first.data ? [first.data, ...more] : []
  const changes = pages.flatMap((p) => p.changes)
  const next = pages.at(-1)?.next ?? null
  if (first.isLoading) return <p className="text-[12.5px] text-faint">Loading…</p>
  if (!changes.length) return <p className="text-[12.5px] text-muted-foreground">No changes recorded yet. Every save is, from now on.</p>
  return (
    <div className="grid gap-0 text-[12.5px]">
      {changes.map((c, i) => (
        // Each item's newest change (the list starts at the newest) is what it is now: nothing to restore.
        <ChangeRow key={`${c.at}-${c.item_id}`} c={c} showName={showName} current={c.action !== 'deleted' && changes.findIndex((x) => x.item_id === c.item_id) === i} />
      ))}
      {next && (
        <div className="pt-2">
          <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => api<Page>('/v1/history', { kind, id, limit, before: next }).then((p) => setMore((m) => [...m, p]))}>
            Older changes
          </Button>
        </div>
      )}
    </div>
  )
}

function ChangeRow({ c, showName, current }: { c: Change; showName: boolean; current: boolean }) {
  const fields = c.action === 'changed' ? fieldChanges(c.before, c.after) : []
  return (
    <div className="grid gap-1 border-b py-2.5 last:border-b-0">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className={cn('font-medium', c.action === 'deleted' && 'text-error')}>{c.actor}</span>
        <span className="text-muted-foreground">
          {c.action} {showName ? <>the {KIND_LABEL[c.kind] ?? c.kind} <span className="text-foreground">{c.name}</span></> : 'it'}
        </span>
        <span className="num ml-auto text-faint" title={clock(c.at)}>{ago(c.at)}</span>
        {current ? <span className="px-2 text-[11.5px] text-faint">current version</span> : <Restore c={c} />}
      </div>
      {fields.length > 0 && (
        <ul className="grid gap-0.5 pl-3">
          {fields.slice(0, 12).map((f) => (
            <li key={f.path} className="num grid grid-cols-[minmax(0,180px)_minmax(0,1fr)] gap-3 text-[11.5px]">
              <span className="truncate text-muted-foreground">{f.path}</span>
              <span className="min-w-0 truncate">
                <span className="text-error/80 line-through decoration-error/40">{brief(f.before)}</span> <span className="text-faint">→</span> <span className="text-ok">{brief(f.after)}</span>
              </span>
            </li>
          ))}
          {fields.length > 12 && <li className="text-[11.5px] text-faint">and {fields.length - 12} more fields</li>}
        </ul>
      )}
    </div>
  )
}

/**
 * Saves the version this change recorded (for a deletion, what it removed), after a second click: as an edit,
 * which is itself a change in the history. A rule restored starts over, as an edited one does.
 */
function Restore({ c }: { c: Change }) {
  const queryClient = useQueryClient()
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const label = c.action === 'deleted' ? 'Bring it back' : 'Restore this version'
  const run = async () => {
    if (!sure) return setSure(true)
    setBusy(true)
    try {
      await api('/v1/history/restore', {}, { method: 'POST', body: { kind: c.kind, id: c.item_id, at: c.at } })
      toast.success(c.action === 'deleted' ? `${c.name} is back` : `${c.name} restored to this version`)
      await queryClient.invalidateQueries()
    } catch (e) {
      toast.error((e as Error).message, { duration: 12_000 })
    } finally {
      setBusy(false)
      setSure(false)
    }
  }
  return (
    <Button size="sm" variant={sure ? 'default' : 'ghost'} className="h-6 px-2 text-[11.5px]" disabled={busy} onBlur={() => setSure(false)} onClick={run} title={c.action === 'deleted' ? 'Create it again as it was, under the same id' : 'Save these settings again, as an edit'}>
      {sure ? 'Click again to confirm' : label}
    </Button>
  )
}
