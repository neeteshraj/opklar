import { Check, ChevronsUpDown, Zap } from '@/components/icons'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { type EventName, useApi } from '@/lib/api'
import { compact } from '@/lib/format'
import { cn } from '@/lib/utils'

export const useEventNames = () => useApi<{ events: EventName[] }>('/v1/events', {}, { staleTime: 30_000 })

export function EventPicker({ value, onChange, label, anyLabel, className }: { value: string | null | undefined; onChange: (v: string | undefined) => void; label: string; anyLabel?: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const events = useEventNames().data?.events ?? []
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} aria-label={label} className={cn('h-7 justify-between gap-2 rounded-md px-2 font-normal', className)}>
          <span className="flex min-w-0 items-center gap-1.5">
            <Zap className="size-3 shrink-0 text-primary" />
            <span className={cn('num truncate text-[12px]', !value && !anyLabel && 'text-muted-foreground')}>{value ?? anyLabel ?? 'Choose an event'}</span>
          </span>
          <ChevronsUpDown className="size-3 shrink-0 text-faint" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search events" className="h-8 text-[12.5px]" />
          <CommandList>
            <CommandEmpty className="py-4 text-center text-[12px]">No event with that name</CommandEmpty>
            <CommandGroup>
              {anyLabel && (
                <CommandItem value="__any__" onSelect={() => (onChange(undefined), setOpen(false))} className="text-[12.5px]">
                  <Check className={cn('size-3', !value ? 'opacity-100' : 'opacity-0')} />
                  {anyLabel}
                </CommandItem>
              )}
              {events.map((e) => (
                <CommandItem key={e.event_name} value={e.event_name} onSelect={() => (onChange(e.event_name), setOpen(false))} className="text-[12.5px]">
                  <Check className={cn('size-3', value === e.event_name ? 'opacity-100' : 'opacity-0')} />
                  <span className="num flex-1 truncate">{e.event_name}</span>
                  <span className="num text-[11px] text-faint">{compact(Number(e.events))}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
