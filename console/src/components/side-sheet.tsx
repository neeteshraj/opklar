import { type ReactNode, useEffect, useRef } from 'react'
import { X } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** A page with the details of one thing on it beside what it shows; `sheet` is a SideSheet, or nothing. */
export function Beside({ sheet, children, className }: { sheet?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('grid grid-cols-[minmax(0,1fr)]', !!sheet && 'lg:grid-cols-[minmax(0,1fr)_25rem]')}>
      <div className={cn('page @container', !!sheet && 'lg:pr-6', className)}>{children}</div>
      {sheet}
    </div>
  )
}

/** The details of one thing on a grey sheet like the sidebar's: at the right of the page, or over it on a narrow screen. */
export function SideSheet({ label, title, note, actions, onClose, children, className }: { label: string; title: ReactNode; note?: ReactNode; actions?: ReactNode; onClose: () => void; children: ReactNode; className?: string }) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    // Not while something lies over the page, or a field is being left.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=dialog], [role=alertdialog], [role=menu]') && !(e.target as HTMLElement).matches?.('input, textarea') && close.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <aside
      aria-label={label}
      className={cn('scrollbar-thin grid auto-rows-max grid-cols-[minmax(0,1fr)] content-start gap-7 overflow-y-auto rounded-xl bg-side p-5 shadow-hairline max-lg:fixed max-lg:inset-x-2 max-lg:top-20 max-lg:bottom-2 max-lg:z-30 max-lg:shadow-near lg:sticky lg:top-[4.5rem] lg:mr-2 lg:mb-2 lg:h-[calc(var(--screen)-5rem)]', className)}
    >
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold tracking-[-0.012em] [overflow-wrap:anywhere]">{title}</h2>
          {note && <div className="text-muted-foreground">{note}</div>}
        </div>
        {actions}
        <Button variant="ghost" size="icon-sm" className="-mt-1 -mr-1.5 text-muted-foreground hover:bg-foreground/5" aria-label={`Close ${label.toLowerCase()}`} onClick={onClose}><X /></Button>
      </header>
      {children}
    </aside>
  )
}

/** A part of a sheet, under its small heading. */
export function SheetPart({ title, children, className }: { title: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('min-w-0', className)}>
      <h3 className="pb-2 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  )
}

/** What is known about something: a name and a value on each line. A fact that is not there is left out. */
export function Facts({ rows, className }: { rows: ([name: string, value: ReactNode] | null | undefined | false | '' | 0)[]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-4 gap-y-2', className)}>
      {rows.map((r) => r && (
        <div key={r[0]} className="contents">
          <dt className="text-muted-foreground">{r[0]}</dt>
          <dd className="num min-w-0 [overflow-wrap:anywhere]">{r[1]}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Attributes as they were sent, keys on the left. `action` stands at the end of a line under the pointer, such as a filter for it. */
export function KeyValues({ entries, action }: { entries: [string, string][]; action?: (key: string, value: string) => ReactNode }) {
  if (!entries.length) return <p className="text-sm text-muted-foreground">None</p>
  return (
    <dl className="text-sm">
      {entries.map(([k, v]) => (
        <div key={k} className="group grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] border-t border-foreground/8">
          <dt className="truncate py-1.5 pr-3 text-muted-foreground" title={k}>{k}</dt>
          <dd className="flex items-start gap-1 py-1.5 font-mono text-xs leading-[1.125rem]">
            <span className="min-w-0 flex-1 break-all">{v}</span>
            {action && <span className="-my-0.5 flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">{action(k, v)}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}
