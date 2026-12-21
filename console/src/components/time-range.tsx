import { useNavigate, useSearch } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Clock, RefreshCw } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { usePreferences } from '@/lib/preferences'
import { PRESETS, type Preset, presetsUpTo, resolveRange, type TimeSearch } from '@/lib/time'

/** The time range for the whole page, read from and written to the URL; `max` is the longest its API serves. */
export function useTimeRange(fallback: Preset = '1h', max?: Preset) {
  const search = useSearch({ strict: false }) as TimeSearch
  // A default range the person chose wins over the page's own.
  return resolveRange(search, usePreferences().range ?? fallback, max)
}

export function TimeRangePicker({ fallback = '1h', max }: { fallback?: Preset; max?: Preset }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const range = useTimeRange(fallback, max)
  return (
    <div className="flex items-center gap-1.5">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md px-2.5 text-[12px] font-normal">
            <Clock className="size-3.5 text-muted-foreground" />
            {range.label}
            <ChevronDown className="size-3 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {presetsUpTo(max).map((p) => (
            <DropdownMenuItem
              key={p}
              className="text-[12.5px]"
              onSelect={() => navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, range: p, from: undefined, to: undefined }) as never })}
            >
              <Check className={range.preset === p ? 'opacity-100' : 'opacity-0'} />
              {PRESETS[p].label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="outline" size="icon" className="size-7 rounded-md" aria-label="Refresh" onClick={() => queryClient.invalidateQueries()}>
        <RefreshCw className="size-3.5" />
      </Button>
    </div>
  )
}
