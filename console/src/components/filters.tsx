import { type ReactNode, useEffect, useState } from 'react'
import { Check, ChevronDown, Search, X } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandItem, CommandList } from '@/components/ui/command'
import { FIELD, Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { compact } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Command as Primitive } from 'cmdk'

/** A field to find something in a list, or in what a page shows. */
export function SearchField({ value, onChange, placeholder, label = placeholder, className, ...props }: { value: string; onChange: (v: string) => void; placeholder: string; label?: string; className?: string } & Omit<React.ComponentProps<'input'>, 'value' | 'onChange'>) {
  return (
    <span className={cn('relative inline-block w-56 max-w-full', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
      <Input {...props} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} className="h-8 pl-9 text-sm" />
    </span>
  )
}

/** A search the server answers: asked with Enter, not with every letter. */
export function SearchBox({ value = '', onCommit, className, ...props }: { value?: string; onCommit: (v: string | undefined) => void; placeholder: string; label?: string; className?: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <form
      role="search"
      className={cn('relative w-80 max-w-full', className)}
      onSubmit={(e) => {
        e.preventDefault()
        onCommit(draft.trim() || undefined)
      }}
    >
      <SearchField {...props} value={draft} onChange={setDraft} className="w-full" />
      {(draft || value) && (
        <Button type="button" variant="ghost" size="icon-xs" className="absolute top-1 right-1 text-muted-foreground" aria-label="Clear the search" onClick={() => { setDraft(''); if (value) onCommit(undefined) }}><X className="size-3" /></Button>
      )}
    </form>
  )
}

/** The filters of a page, in one row under its title that breaks where it must. */
export const FilterBar = ({ children, className }: { children: ReactNode; className?: string }) => <div role="group" aria-label="Filters" className={cn('flex flex-wrap items-center gap-2', className)}>{children}</div>

/** One filter: a grey pill that says what it is about, and once it is on, what for. What one sets it with opens under it. */
export function FilterPill({ label, on, onClear, children, className, open, onOpenChange, ...content }: { label: string; on?: ReactNode; onClear: () => void; children: ReactNode; className?: string; open?: boolean; onOpenChange?: (open: boolean) => void } & Pick<React.ComponentProps<typeof PopoverContent>, 'onOpenAutoFocus'>) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <span className="inline-flex h-8 max-w-full min-w-0 items-center rounded-full bg-fill text-sm transition-colors hover:bg-fill-hover has-aria-expanded:bg-fill-hover">
        <PopoverTrigger className={cn('inline-flex h-8 min-w-0 items-center gap-1.5 rounded-full pl-3.5 font-medium', on ? 'pr-1.5' : 'pr-3')}>
          <span className={cn('shrink-0', on && 'font-normal text-muted-foreground')}>{label}</span>
          {on ? <span className="max-w-[26ch] truncate">{on}</span> : <ChevronDown className="size-3 text-muted-foreground" />}
        </PopoverTrigger>
        {on && <button type="button" aria-label={`Clear ${label.toLowerCase()}`} onClick={onClear} className="mr-1 grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-foreground/7 hover:text-foreground"><X className="size-3" /></button>}
      </span>
      <PopoverContent align="start" className={cn('w-64 gap-0 p-1.5', className)} {...content}>{children}</PopoverContent>
    </Popover>
  )
}

export type FilterOption = { value: string; label?: ReactNode; count?: number }

/** A filter one picks from a list, one or several, each with how many it would show. A long list can be searched. */
export function FilterMenu({ label, options = [], value = [], onChange, single = false, empty = 'Nothing in this range' }: { label: string; options?: FilterOption[]; value?: string[]; onChange: (v: string[] | undefined) => void; single?: boolean; empty?: string }) {
  const [open, setOpen] = useState(false)
  // What is chosen stays in the list, also when nothing of it is left to count.
  const all = [...options, ...value.filter((v) => !options.some((o) => o.value === v)).map((v): FilterOption => ({ value: v }))]
  const pick = (v: string) => {
    const next = single ? (value.includes(v) ? [] : [v]) : value.includes(v) ? value.filter((x) => x !== v) : [...value, v]
    onChange(next.length ? next : undefined)
    if (single) setOpen(false)
  }
  const names = value.map((v) => all.find((o) => o.value === v)?.label ?? v)
  return (
    <FilterPill
      label={label}
      open={open}
      onOpenChange={setOpen}
      on={value.length ? names.map((n, i) => <span key={value[i]}>{i > 0 && ', '}{n}</span>) : undefined}
      onClear={() => onChange(undefined)}
      // The arrow keys work at once, with or without the field.
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        const find = (what: string) => (e.currentTarget as HTMLElement).querySelector<HTMLElement>(what)
        ;(find('[cmdk-input]') ?? find('[cmdk-root]'))?.focus()
      }}
    >
      <Command loop className="outline-none">
        {all.length > 8 && <Primitive.Input placeholder={`Find a ${label.toLowerCase()}`} aria-label={`Find a ${label.toLowerCase()}`} className={cn(FIELD, 'mb-1.5 h-8 px-3 text-sm')} />}
        <CommandList className="p-0">
          <CommandEmpty className="py-5 text-sm">{all.length ? 'Nothing by that name' : empty}</CommandEmpty>
          {all.map((o) => (
            <CommandItem key={o.value} value={o.value} onSelect={() => pick(o.value)} aria-checked={value.includes(o.value)} className="min-h-8 gap-2 px-2.5 text-sm">
              <span className="grid size-4 shrink-0 place-items-center">{value.includes(o.value) && <Check />}</span>
              <span className="min-w-0 flex-1 truncate">{o.label ?? o.value}</span>
              {o.count !== undefined && <span className="num text-xs text-muted-foreground">{compact(o.count)}</span>}
            </CommandItem>
          ))}
        </CommandList>
      </Command>
    </FilterPill>
  )
}
