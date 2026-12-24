import { Command as Primitive } from 'cmdk'
import { type ReactNode, useState } from 'react'
import { Check, ChevronDown } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandItem, CommandList } from '@/components/ui/command'
import { FIELD } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { type EventName, useApi } from '@/lib/api'
import { compact } from '@/lib/format'
import { cn } from '@/lib/utils'

export const useEventNames = () => useApi<{ events: EventName[] }>('/v1/events', {}, { staleTime: 30_000 })

/** `note` stands at the end of the line, where a count does. */
export type Choice = { value: string; label?: string; count?: number; note?: ReactNode }

/** The list one word of a question is chosen from, or several words. A long one can be searched; with `other` it also takes what is not in it. */
export function Choices({ value, options, find = 'Find by name', empty = 'Nothing to choose', other, autoFocus, onPick }: { value?: string | string[]; options: Choice[]; find?: string; empty?: ReactNode; other?: (typed: string) => Choice | undefined; autoFocus?: boolean; onPick: (v: string) => void }) {
  const [typed, setTyped] = useState('')
  const own = other?.(typed.trim())
  const chosen = [value ?? []].flat()
  return (
    <Command loop defaultValue={chosen[0]} className="outline-none">
      {(other || options.length > 9) && <Primitive.Input value={typed} onValueChange={setTyped} placeholder={find} aria-label={find} autoFocus={autoFocus} className={cn(FIELD, 'mb-1.5 h-8 shrink-0 px-3 text-sm')} />}
      <CommandList className="p-0">
        {!own && <CommandEmpty className="px-2.5 py-5 text-sm">{options.length ? 'Nothing by that name' : empty}</CommandEmpty>}
        {options.map((o) => (
          <CommandItem key={o.value} value={o.value} keywords={o.label ? [o.label] : undefined} onSelect={() => onPick(o.value)} aria-checked={chosen.includes(o.value)} className="min-h-8 gap-2 px-2.5 text-sm">
            {value !== undefined && <span className="grid size-4 shrink-0 place-items-center">{chosen.includes(o.value) && <Check />}</span>}
            <span className="min-w-0 flex-1 truncate">{o.label ?? o.value}</span>
            {(o.note || o.count !== undefined) && <span className="num text-xs text-muted-foreground">{o.note ?? compact(o.count)}</span>}
          </CommandItem>
        ))}
        {own && <CommandItem forceMount value={`typed:${own.value}`} onSelect={() => onPick(own.value)} className="min-h-8 px-2.5 text-sm">{own.label ?? own.value}</CommandItem>}
      </CommandList>
    </Command>
  )
}

/** The list, or the field above it, has the keyboard as soon as it opens. */
export const focusList = (e: Event) => {
  e.preventDefault()
  const list = e.currentTarget as HTMLElement
  // Asked for together, the list would come first: the field is inside it.
  ;(list.querySelector<HTMLElement>('[cmdk-input]') ?? list.querySelector<HTMLElement>('[cmdk-root]'))?.focus({ preventScroll: true })
}

/** One word of a question, to press and change: a grey pill with what is chosen, and under it what else it can be. */
export function Pick({ label, value, placeholder = 'choose', onChange, className, ...list }: { label: string; value?: string; placeholder?: string; options: Choice[]; empty?: ReactNode; onChange: (v: string) => void; className?: string }) {
  const [open, setOpen] = useState(false)
  const shown = list.options.find((o) => o.value === value)?.label ?? value
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" role="combobox" aria-expanded={open} aria-label={`${label}: ${shown || placeholder}`} className={cn('max-w-full min-w-0', className)}>
          <span className={cn('truncate', !shown && 'text-muted-foreground')}>{shown || placeholder}</span>
          <ChevronDown className="size-3 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 gap-0 p-1.5" onOpenAutoFocus={focusList}>
        <Choices value={value} {...list} onPick={(v) => { onChange(v); setOpen(false) }} />
      </PopoverContent>
    </Popover>
  )
}

const ANY = '__any__'

/** An event by name, each with how often it came. With `anyLabel` it can also be any of them: then `onChange` gets nothing. */
export function EventPicker({ value, onChange, label, anyLabel, className }: { value: string | null | undefined; onChange: (v: string | undefined) => void; label: string; anyLabel?: string; className?: string }) {
  const events = useEventNames().data?.events ?? []
  return (
    <Pick
      label={label}
      value={value || (anyLabel && ANY)}
      placeholder="choose an event"
      options={[...(anyLabel ? [{ value: ANY, label: anyLabel }] : []), ...events.map((e) => ({ value: e.event_name, count: Number(e.events) }))]}
      empty="No event was sent yet"
      onChange={(v) => onChange(v === ANY ? undefined : v)}
      className={className}
    />
  )
}
