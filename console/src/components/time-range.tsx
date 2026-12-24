import { useNavigate, useSearch } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Clock, RefreshCw } from '@/components/icons'
import { Lamp } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { LIVE_EVERY, setLive, useLive } from '@/lib/live'
import { useApi } from '@/lib/api'
import { between } from '@/lib/format'
import { usePreferences } from '@/lib/preferences'
import { keptFor, PRESETS, type Preset, presetsUpTo, resolveRange, type TimeSearch } from '@/lib/time'

/** The time range for the whole page, read from and written to the URL; `max` is the longest its API serves. */
export function useTimeRange(fallback: Preset = '1h', max?: Preset) {
  const search = useSearch({ strict: false }) as TimeSearch
  const live = useLive()
  // A default range the person chose wins over the page's own; in live mode the window follows the clock.
  return resolveRange(search, usePreferences().range ?? fallback, max, live.every ? live.now : undefined)
}

/** The time range of the page, how often it refreshes by itself, and a button to do it now. */
export function TimeRangePicker({ fallback = '1h', max }: { fallback?: Preset; max?: Preset }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const range = useTimeRange(fallback, max)
  const kept = useApi<{ retention: { traces: number; logs: number; exceptions: number; metrics: number } }>('/v1/server/retention', {}, { staleTime: 5 * 60_000 }).data?.retention
  // On pages with no limit of their own: as far back as anything is kept, at least 30 days.
  const days = kept ? Math.max(kept.traces, kept.logs, kept.exceptions, kept.metrics) : 30
  const longest = max ?? (days >= 365 ? '1y' : days >= 90 ? '90d' : '30d')
  const { every } = useLive()
  // A fixed range stands still: only one that ends now can follow the clock.
  const live = range.preset !== null && every > 0
  return (
    <div className="flex items-center gap-1.5">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label={`Time range: ${labelOf(range)}${live ? ', live' : ''}`}>
            {live ? <Lamp tone="green" className="animate-pulse motion-reduce:animate-none" /> : <Clock className="text-muted-foreground" />}
            {labelOf(range)}
            <ChevronDown className="size-3 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {presetsUpTo(longest).map((p) => (
            <DropdownMenuCheckboxItem key={p} checked={range.preset === p} onSelect={() => navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, range: p, from: undefined, to: undefined }) as never })}>
              {PRESETS[p].label}
            </DropdownMenuCheckboxItem>
          ))}
          {/* A longer range shows no more of what is gone. */}
          {kept && PRESETS[longest].ms > Math.min(kept.traces, kept.logs, kept.exceptions, kept.metrics) * PRESETS['24h'].ms && <p className="px-2.5 pt-1 pb-1.5 text-xs text-muted-foreground">{keptFor(kept)}</p>}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Refresh by itself{range.preset === null && ': pick a range above first'}</DropdownMenuLabel>
          <div className="flex gap-px">
            {([0, ...LIVE_EVERY] as const).map((sec) => (
              <DropdownMenuItem key={sec} disabled={range.preset === null} aria-label={sec ? `Every ${sec} seconds` : 'Off'} aria-current={every === sec || undefined} onSelect={() => setLive(sec)} className="flex-1 justify-center px-0 text-xs aria-[current]:bg-foreground/7 aria-[current]:font-semibold">
                {sec === 0 ? 'Off' : sec < 60 ? `${sec} s` : '1 min'}
              </DropdownMenuItem>
            ))}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="outline" size="icon-sm" className="text-muted-foreground" aria-label="Refresh" onClick={() => queryClient.invalidateQueries()}>
        <RefreshCw />
      </Button>
    </div>
  )
}

/** "Last hour", or for a fixed range when it was: "14:02 to 14:28 on Dec 22". */
const labelOf = (range: ReturnType<typeof useTimeRange>) => (range.preset ? range.label : between(range.from, range.to))
