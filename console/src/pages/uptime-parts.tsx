// What the pages and dialogs of uptime are built of.
import { type ReactNode, useState } from 'react'
import { ArrowSquareOut, Check as CheckMark, ChevronDown } from '@/components/icons'
import { CHOICE, CopyButton, type Tone } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { Slot } from './uptime-strip'

const BAR: Record<Tone, string> = { red: 'bg-red', amber: 'bg-amber', green: 'bg-green', grey: 'bg-fill' }
/** What came back over time, oldest first; `label` says it for those who cannot see it. One that is `down` ends in red, however well its last stretch began. */
export function Strip({ slots, down = false, label, className }: { slots: Slot[]; down?: boolean; label: string; className?: string }) {
  return (
    <span role="img" aria-label={label} className={cn('@container block h-6', className)}>
      {/* The gap is a part of a bar's room: a hundred bars on a phone are still a hundred bars. */}
      <span className="flex h-full" style={{ gap: `clamp(1px, ${28 / slots.length}cqw, 3px)` }}>
        {slots.map((s, i) => <i key={s.from} title={s.says} className={cn('min-w-0 flex-1 rounded-[3px]', BAR[down && i === slots.length - 1 ? 'red' : s.tone])} />)}
      </span>
    </span>
  )
}

/** An address one copies or opens. */
export function Address({ url, label, className }: { url: string; label: string; className?: string }) {
  return (
    <span className={cn('flex max-w-full min-w-0 items-center rounded-lg bg-panel py-0.5 pr-0.5 pl-3', className)}>
      <code className="min-w-0 flex-1 truncate font-mono text-sm" title={url}>{url}</code>
      <CopyButton value={url} label={label} />
      {/^https?:/.test(url) && <Button asChild variant="ghost" size="icon-sm" className="text-muted-foreground"><a href={url} target="_blank" rel="noreferrer" aria-label={`Open ${label}`}><ArrowSquareOut /></a></Button>}
    </span>
  )
}

/** Several of a few things, all of them in sight; what is chosen carries a check mark. */
export function Pills({ label, options, value, onChange }: { label: string; options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div role="group" aria-label={label} className="flex w-fit max-w-full flex-wrap gap-y-0.5 rounded-2xl bg-fill p-0.5">
      {options.map((o) => {
        const on = value.includes(o.value)
        return (
          <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])} className={cn(CHOICE, on && 'bg-raised pl-2.5 text-foreground shadow-chosen')}>
            {on && <CheckMark className="size-3.5" />}{o.label}
          </button>
        )
      })}
    </div>
  )
}

/** A dialog whose title and buttons stay in sight while what lies between them scrolls. */
export function Frame({ title, says, footer, onClose, className, children }: { title: string; says: ReactNode; footer: ReactNode; onClose: () => void; className?: string; children: ReactNode }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={cn('grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden', className)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{says}</DialogDescription>
        </DialogHeader>
        {/* As wide as the sheet: its scrollbar stands at the edge, and the ring round a field is whole. */}
        <div className="scrollbar-thin -mx-6 -my-1 overflow-y-auto px-6 py-1">{children}</div>
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The part of a form that is rarely needed; shut, it says in a few words how that is set. */
export function Folded({ open: initial = false, says, children, className }: { open?: boolean; says?: string; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(initial)
  return (
    <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-4', className)}>
      <div className="-ml-3 flex min-w-0 items-center gap-1.5">
        <Button variant="ghost" size="sm" className="px-3" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} /> More options</Button>
        {!open && says && <span className="min-w-0 truncate text-sm text-muted-foreground">{says}</span>}
      </div>
      {open && children}
    </div>
  )
}

// ---------- where it is checked from ----------

/** A place probes run from: this server, or one with an agent of ours. */
export type Place = { id: string; name: string; created_at: string; last_seen?: string; version?: string }
export function usePlaces() {
  const answer = useApi<{ locations: Place[] }>('/v1/uptime/locations', {}, { refetchInterval: 30_000 })
  const places = answer.data?.locations ?? []
  const find = (id: string) => places.find((p) => p.id === id)
  return {
    answer,
    places,
    nameOf: (id: string) => (id === 'server' ? 'This server' : (find(id)?.name ?? id)),
    /** Removing a place takes it off its checks. What it answered before is kept, and so is a check that named it in an older version. */
    removed: (id: string) => !!answer.data && id !== 'server' && !find(id),
  }
}
