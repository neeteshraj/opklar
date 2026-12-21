import { useNavigate, useSearch } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Clock, RefreshCw } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { LIVE_EVERY, setLive, useLive } from '@/lib/live'
import { useApi } from '@/lib/api'
import { usePreferences } from '@/lib/preferences'
import { PRESETS, type Preset, presetsUpTo, resolveRange, type TimeSearch } from '@/lib/time'

/** The time range for the whole page, read from and written to the URL; `max` is the longest its API serves. */
export function useTimeRange(fallback: Preset = '1h', max?: Preset) {
  const search = useSearch({ strict: false }) as TimeSearch
  const live = useLive()
  // A default range the person chose wins over the page's own; in live mode the window follows the clock.
  return resolveRange(search, usePreferences().range ?? fallback, max, live.every ? live.now : undefined)
}

export function TimeRangePicker({ fallback = '1h', max }: { fallback?: Preset; max?: Preset }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const range = useTimeRange(fallback, max)
  const longest = useLongestRetained()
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
          {presetsUpTo(max ?? longest).map((p) => (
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
      <LiveToggle custom={range.preset === null} />
    </div>
  )
}

/** Live mode: off, or a refresh every few seconds with the window sliding along. Not for a fixed range. */
function LiveToggle({ custom }: { custom: boolean }) {
  const live = useLive()
  const on = live.every > 0 && !custom
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={custom}
          title={custom ? 'Live needs a relative range, such as the last hour' : undefined}
          aria-label={on ? `Live, refreshing every ${live.every} seconds` : 'Live mode'}
          className={cn('h-7 gap-1.5 rounded-md px-2.5 text-[12px] font-normal', on && 'border-ok/50 text-ok')}
        >
          <span className={cn('size-1.5 rounded-full', on ? 'animate-pulse bg-ok motion-reduce:animate-none' : 'bg-faint')} />
          {on ? `Live · ${live.every < 60 ? `${live.every}s` : '1m'}` : 'Live'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem className="text-[12.5px]" onSelect={() => setLive(0)}>
          <Check className={on ? 'opacity-0' : 'opacity-100'} />
          Off
        </DropdownMenuItem>
        {LIVE_EVERY.map((sec) => (
          <DropdownMenuItem key={sec} className="text-[12.5px]" onSelect={() => setLive(sec)}>
            <Check className={live.every === sec ? 'opacity-100' : 'opacity-0'} />
            Every {sec < 60 ? `${sec} seconds` : 'minute'}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The longest preset worth offering on pages with no limit of their own: what this server keeps, at least 30 days. */
function useLongestRetained(): Preset {
  const r = useApi<{ retention: { traces: number; logs: number; exceptions: number; metrics: number } }>('/v1/server/retention', {}, { staleTime: 5 * 60_000 }).data?.retention
  const days = r ? Math.max(r.traces, r.logs, r.exceptions, r.metrics) : 30
  return days >= 365 ? '1y' : days >= 90 ? '90d' : '30d'
}
