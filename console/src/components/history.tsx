// The setup history: who changed which alert rule, check, dashboard, SLO, status page or on-call schedule or
// route, and what changed, field by field. For the whole project (Settings) or one item (its page).
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { usePeople } from '@/components/alert-lookups'
import { capital } from '@/components/alert-words'
import { confirmed } from '@/components/confirm'
import { Empty, Once } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { api, useApi } from '@/lib/api'
import { brief, fieldChanges } from '@/lib/diff'
import { ago, clock } from '@/lib/format'

export type Change = { at: string; kind: string; item_id: string; name: string; actor: string; action: 'created' | 'changed' | 'deleted'; before: unknown; after: unknown }
type Page = { changes: Change[]; next: string | null }

export const KIND_LABEL: Record<string, string> = { alert_rule: 'alert rule', schedule: 'schedule', route: 'route', uptime_check: 'uptime check', dashboard: 'dashboard', slo: 'SLO', status_page: 'status page' }

/** Changes newest first, `limit` at a time; of one kind or one item when given. */
export function ChangeList({ kind, id, limit = 20, showName = true }: { kind?: string; id?: string; limit?: number; showName?: boolean }) {
  const first = useApi<Page>('/v1/history', { kind, id, limit })
  // What was read on from one first page. When that changes, all of them do.
  const [older, setOlder] = useState<{ after?: Page; pages: Page[] }>({ pages: [] })
  const pages = first.data ? [first.data, ...(older.after === first.data ? older.pages : [])] : []
  const changes = pages.flatMap((p) => p.changes)
  const next = pages.at(-1)?.next
  return (
    <Once of={[first]} rows={4}>
      {changes.length ? (
        <div className="@container grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
          <ol className="w-full divide-y">
            {changes.map((c, i) => (
              // Each item's newest change (the list starts at the newest) is what it is now: nothing to restore.
              <ChangeRow key={`${c.at}-${c.item_id}`} c={c} showName={showName} current={c.action !== 'deleted' && changes.findIndex((x) => x.item_id === c.item_id) === i} />
            ))}
          </ol>
          {next && (
            <Button size="sm" variant="ghost" className="-ml-3.5 text-muted-foreground" onClick={() => api<Page>('/v1/history', { kind, id, limit, before: next }).then((p) => setOlder({ after: first.data, pages: [...pages.slice(1), p] }), (e: Error) => toast.error(e.message))}>
              Older changes
            </Button>
          )}
        </div>
      ) : (
        <Empty slim title="No changes yet">Every save from now on is kept here, and can be taken back.</Empty>
      )}
    </Once>
  )
}

/** "condition.window_minutes" as one reads it: "Condition window minutes". Lists count from one. */
const words = (path: string) => capital(path.split('.').map((p) => (/^\d+$/.test(p) ? Number(p) + 1 : p.replaceAll('_', ' '))).join(' '))

function ChangeRow({ c, showName, current }: { c: Change; showName: boolean; current: boolean }) {
  const person = usePeople()
  const fields = c.action === 'changed' ? fieldChanges(c.before, c.after) : []
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 py-3 first:pt-0 @lg:grid-cols-[6.5rem_minmax(0,1fr)_auto]">
      <time dateTime={c.at} title={clock(c.at)} className="num col-span-2 text-sm leading-6 text-muted-foreground @lg:col-span-1">{ago(c.at)}</time>
      <p className="min-w-0 leading-6 text-pretty [overflow-wrap:anywhere]">
        <span className="font-semibold" title={c.actor}>{capital(person(c.actor).first)}</span> {c.action} {showName ? <>the {KIND_LABEL[c.kind] ?? c.kind} <span className="font-semibold">{c.name}</span></> : 'it'}
      </p>
      <span className="text-sm leading-6 text-muted-foreground">{current ? 'current version' : <Restore c={c} />}</span>
      {fields.length > 0 && (
        <dl className="col-span-2 grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)] gap-x-4 gap-y-1 @lg:col-start-2">
          {fields.slice(0, 12).map((f) => (
            <div key={f.path} className="col-span-2 grid grid-cols-subgrid items-baseline">
              <dt className="truncate text-muted-foreground" title={f.path}>{words(f.path)}</dt>
              <dd className="[overflow-wrap:anywhere]"><del className="mr-2.5 text-error">{brief(f.before)}</del><ins className="font-medium text-ok no-underline">{brief(f.after)}</ins></dd>
            </div>
          ))}
          {fields.length > 12 && <div className="col-span-2 text-muted-foreground">and {fields.length - 12} more</div>}
        </dl>
      )}
    </li>
  )
}

/**
 * Saves the version this change recorded (for a deletion, what it removed) as an edit, which is itself a change in
 * the history. A rule restored starts over, as an edited one does.
 */
function Restore({ c }: { c: Change }) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const gone = c.action === 'deleted'
  const run = async () => {
    if (!(await confirmed(gone ? { title: `Bring “${c.name}” back?`, body: 'It is made again as it was, under the same id.', action: 'Bring it back' } : { title: `Restore this version of “${c.name}”?`, body: 'These settings are saved again, as an edit. The ones it has now stay in the history.', action: 'Restore' }))) return
    setBusy(true)
    try {
      await api('/v1/history/restore', {}, { method: 'POST', body: { kind: c.kind, id: c.item_id, at: c.at } })
      toast.success(gone ? `${c.name} is back` : `${c.name} is as it was`)
      await queryClient.invalidateQueries()
    } catch (e) {
      toast.error((e as Error).message, { duration: 12_000 })
    } finally {
      setBusy(false)
    }
  }
  return <Button size="xs" variant="ghost" className="-my-0.5 -mr-2.5" disabled={busy} onClick={run}>{gone ? 'Bring it back' : 'Restore this version'}</Button>
}
