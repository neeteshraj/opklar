'use client'

import { Activity, ChevronRight, Pause, Play } from 'lucide-react'
import { Suspense, useEffect, useRef, useState } from 'react'
import { EventPicker } from '@/components/event-picker'
import { EmptyState, ErrorNotice, PageHeader, Panel } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useQueryState } from '@/hooks/use-query-state'
import { type RecentEvent, useApi } from '@/lib/api'
import { ago } from '@/lib/format'
import { cn } from '@/lib/utils'

export default function LivePage() {
  return (
    <Suspense>
      <Live />
    </Suspense>
  )
}

function Live() {
  const { params, set } = useQueryState()
  const event = params.get('event')
  const [paused, setPaused] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const seen = useRef(new Set<string>())
  const { data, error } = useApi<{ events: RecentEvent[] }>(
    '/v1/events/recent',
    { event_name: event ?? undefined, limit: 100 },
    { refreshInterval: paused ? 0 : 2000, refreshWhenHidden: false },
  )
  // Rows that were not on screen before get a brief highlight.
  const first = seen.current.size === 0
  const rows = (data?.events ?? []).map((e) => ({ e, fresh: !first && !seen.current.has(e.event_id) }))
  useEffect(() => {
    for (const e of data?.events ?? []) seen.current.add(e.event_id)
  }, [data])

  return (
    <>
      <PageHeader title="Live events" description="The newest arrivals from the last 24 hours, refreshed every 2 seconds.">
        <EventPicker label="Filter by event" value={event} onChange={(v) => set({ event: v })} allowAny="All events" className="w-56" />
        <Button variant="outline" className="h-9 rounded-[10px]" onClick={() => setPaused(!paused)} aria-pressed={paused}>
          {paused ? <Play /> : <Pause />}
          {paused ? 'Resume' : 'Pause'}
        </Button>
      </PageHeader>
      <ErrorNotice error={error} />
      <Panel
        title={
          <span className="flex items-center gap-2">
            <span className="relative flex size-2">
              {!paused && <span className="ping-dot absolute inline-flex size-full rounded-full bg-good" />}
              <span className={cn('relative inline-flex size-2 rounded-full', paused ? 'bg-muted-foreground' : 'bg-good')} />
            </span>
            {paused ? 'Paused' : 'Streaming'}
          </span>
        }
        description={data ? `${data.events.length} most recent` : undefined}
        delay={40}
      >
        {!data ? (
          <div className="flex flex-col gap-2 px-5 pb-5">
            {Array.from({ length: 10 }, (_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Activity className="size-5" />} title="No events in the last 24 hours" />
        ) : (
          <ul className="divide-y border-t">
            {rows.map(({ e, fresh }) => {
              const props = JSON.parse(e.properties || '{}') as Record<string, unknown>
              const entries = Object.entries(props)
              const expanded = open === e.event_id
              return (
                <li key={e.event_id} className={cn(fresh && 'rise bg-accent/40 transition-colors duration-1000')}>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : e.event_id)}
                    className="grid w-full grid-cols-[16px_76px_minmax(0,180px)_minmax(0,160px)_minmax(0,1fr)] items-center gap-4 px-5 py-2.5 text-left text-[13px] outline-none hover:bg-muted/50 focus-visible:bg-muted/60 max-md:grid-cols-[16px_64px_minmax(0,1fr)]"
                  >
                    <ChevronRight className={cn('size-3.5 text-muted-foreground transition-transform', expanded && 'rotate-90')} />
                    <span className="text-[12px] text-muted-foreground tabular" title={new Date(e.ingested_at).toLocaleString()}>
                      {ago(e.ingested_at)}
                    </span>
                    <span className="truncate font-mono font-medium">{e.event_name}</span>
                    <span className="truncate font-mono text-[12px] text-muted-foreground max-md:hidden">{e.user_id || e.anonymous_id || '—'}</span>
                    <span className="flex min-w-0 gap-3 overflow-hidden font-mono text-[12px] text-muted-foreground max-md:hidden">
                      {entries.slice(0, 4).map(([k, v]) => (
                        <span key={k} className="truncate">
                          {k}=<span className="text-foreground">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span>
                        </span>
                      ))}
                      {entries.length > 4 && <span className="shrink-0">+{entries.length - 4}</span>}
                    </span>
                  </button>
                  {expanded && (
                    <pre className="mx-5 mb-3 max-h-96 overflow-auto rounded-xl bg-muted/60 p-4 font-mono text-[12px] leading-relaxed">
                      {JSON.stringify({ ...e, properties: props }, null, 2)}
                    </pre>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Panel>
    </>
  )
}
