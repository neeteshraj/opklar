// What the pages of the settings share: the title with one line under it, the column of settings, and the bar that saves them.
import { type FormEvent, type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { PageBar } from '@/components/shell'
import { SETTINGS, type SettingsSection } from '@/components/sidebar'
import { Beside } from '@/components/side-sheet'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const ITEMS = SETTINGS.flatMap((g) => g.items)

/** For someone who may look at a setting of the whole server, and not change it. */
export const OWNER_ONLY = 'Only the server’s owner, the first account, can change it.'

/** One page of the settings: its name in the sidebar as the title, how it stands, one line on what it is for, and what one sets. */
export function Section({ id, title, state, actions, lead, sheet, children }: { id: SettingsSection; title?: string; state?: ReactNode; actions?: ReactNode; lead: ReactNode; sheet?: ReactNode; children?: ReactNode }) {
  return (
    <>
      <PageBar title={title ?? ITEMS.find((i) => i.id === id)!.label} state={state}>{actions}</PageBar>
      <Beside sheet={sheet}>
        <p className="-mt-3 -mb-4 max-w-[46rem] text-pretty text-muted-foreground">{lead}</p>
        {children}
      </Beside>
    </>
  )
}

/** Groups of settings one below the other, no wider than text is easy to read. */
export const Column = ({ children }: { children: ReactNode }) => <div className="flex max-w-[46rem] min-w-0 flex-col gap-11">{children}</div>

/** A name in a table: it gives way before the columns behind it leave the page. All of it shows under the pointer. */
export const Name = ({ children, className }: { children?: string; className?: string }) => <span className={cn('block w-max max-w-[min(36ch,52vw)] truncate', className)} title={children}>{children}</span>

/** For a word one presses at the end of a table's row: it ends where the table does, and its ring stays inside, for what scrolls sideways cuts both. */
export const ROW_END = '-mr-3 -outline-offset-2'

/** For a GroupRow whose control is small: it stays beside its name, also on a phone. */
export const ONE_LINE = 'flex-nowrap gap-x-4 *:last:shrink-0'

/** What a field one types into carries, so that Enter in it saves the changes. */
export const CHANGES = 'changes'

/** Stands at the foot of a Column while something in it is changed and not saved, in sight wherever one has scrolled to. */
export function SaveBar({ changed, ready = true, onSave, onUndo }: { changed: boolean; ready?: boolean; onSave: () => Promise<unknown>; onUndo: () => void }) {
  const [busy, setBusy] = useState(false)
  if (!changed) return null
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    await onSave().catch((err: Error) => toast.error(err.message))
    setBusy(false)
  }
  return (
    <form id={CHANGES} aria-label="Changes" onSubmit={save} className="sticky bottom-4 z-10 flex items-center gap-2 rounded-full bg-menu py-2 pr-2 pl-5 shadow-near">
      <span role="status" className="mr-auto">Not saved yet</span>
      <Button type="button" variant="ghost" size="sm" onClick={onUndo}>Undo</Button>
      <Button type="submit" size="sm" disabled={busy || !ready}>Save</Button>
    </form>
  )
}
