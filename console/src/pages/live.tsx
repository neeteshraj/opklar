import { useNavigate, useSearch } from '@tanstack/react-router'
import { ChevronRight, Pause, Play } from '@/components/icons'
import { useState } from 'react'
import { EventPicker } from '@/components/event-picker'
import { Empty, ErrorBox, Loading } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { type RecentEvent, useApi } from '@/lib/api'
import { clock } from '@/lib/format'
import { cn } from '@/lib/utils'

export function LivePage() {
  const search = useSearch({ from: '/live' })
  const navigate = useNavigate({ from: '/live' })
  const [paused, setPaused] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const { data, error, isLoading } = useApi<{ events: RecentEvent[] }>('/v1/events/recent', { event_name: search.event, limit: 200 }, { refetchInterval: paused ? false : 2000 })
  return (
    <>
      <PageBar title="Event stream">
        <EventPicker label="Filter by event" value={search.event} onChange={(v) => navigate({ search: { event: v }, replace: true })} anyLabel="all events" className="w-52" />
        <Button variant="outline" size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" aria-pressed={paused} onClick={() => setPaused(!paused)}>
          {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          {paused ? 'Resume' : 'Pause'}
        </Button>
      </PageBar>
      <ErrorBox error={error} />
      {isLoading ? <Loading rows={14} /> : (data?.events.length ?? 0) === 0 ? <Empty title="Nothing in the last 24 hours" /> : (
        <div className="num text-[12px]">
          {data!.events.map((e) => {
            const props = JSON.parse(e.properties || '{}') as Record<string, unknown>
            const expanded = open === e.event_id
            return (
              <div key={e.event_id} className="border-b border-border/50">
                <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : e.event_id)} className="flex h-7 w-full items-center gap-3 px-4 text-left hover:bg-row-hover">
                  <ChevronRight className={cn('size-3 shrink-0 text-faint transition-transform', expanded && 'rotate-90')} />
                  <span className="min-w-24 shrink-0 whitespace-nowrap text-faint">{clock(e.ingested_at)}</span>
                  <span className="w-48 shrink-0 truncate text-foreground">{e.event_name}</span>
                  <span className="w-40 shrink-0 truncate text-muted-foreground">{e.user_id || e.anonymous_id || '–'}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {Object.entries(props).slice(0, 6).map(([k, v]) => (
                      <span key={k} className="mr-3"><span className="text-faint">{k}=</span>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span>
                    ))}
                  </span>
                </button>
                {expanded && <pre className="scrollbar-thin mx-4 mb-2 max-h-80 overflow-auto rounded-[3px] border bg-panel p-3 text-[11.5px] leading-relaxed">{JSON.stringify({ ...e, properties: props }, null, 2)}</pre>}
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}
