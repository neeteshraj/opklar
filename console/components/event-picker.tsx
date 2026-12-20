'use client'

import { Check, ChevronsUpDown, Zap } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { type EventName, useApi } from '@/lib/api'
import { compact } from '@/lib/format'
import { cn } from '@/lib/utils'

export function useEventNames() {
  return useApi<{ events: EventName[] }>('/v1/events', {}, { refreshInterval: 30_000 })
}

/** Searchable event list with how often each was seen in the last 30 days. */
export function EventPicker({
  value,
  onChange,
  placeholder = 'Choose an event',
  allowAny,
  label,
  className,
}: {
  value: string | null
  onChange: (name: string | null) => void
  placeholder?: string
  /** Adds an "Any event" option, returned as null. */
  allowAny?: string
  label: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const { data } = useEventNames()
  const events = data?.events ?? []
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          className={cn('h-9 justify-between gap-2 rounded-[10px] bg-card font-normal', className)}
        >
          <span className={cn('flex min-w-0 items-center gap-2 truncate', !value && !allowAny && 'text-muted-foreground')}>
            <Zap className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="truncate font-mono text-[12.5px]">{value ?? allowAny ?? placeholder}</span>
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search events…" />
          <CommandList>
            <CommandEmpty>No event with that name.</CommandEmpty>
            <CommandGroup>
              {allowAny && (
                <CommandItem
                  value="__any__"
                  onSelect={() => {
                    onChange(null)
                    setOpen(false)
                  }}
                >
                  <Check className={cn('size-3.5', value === null ? 'opacity-100' : 'opacity-0')} />
                  <span className="text-[13px]">{allowAny}</span>
                </CommandItem>
              )}
              {events.map((e) => (
                <CommandItem
                  key={e.event_name}
                  value={e.event_name}
                  onSelect={() => {
                    onChange(e.event_name)
                    setOpen(false)
                  }}
                >
                  <Check className={cn('size-3.5', value === e.event_name ? 'opacity-100' : 'opacity-0')} />
                  <span className="flex-1 truncate font-mono text-[12.5px]">{e.event_name}</span>
                  <span className="tabular text-[11px] text-muted-foreground">{compact(Number(e.events))}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
