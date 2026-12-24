import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { counted } from '@/components/dead-letters'
import { EventPicker } from '@/components/event-picker'
import { Broadcast, Filter, Pause, Play } from '@/components/icons'
import { CopyButton, Empty, ErrorBox, Lamp, Loading, State } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { Beside, Facts, KeyValues, SheetPart, SideSheet } from '@/components/side-sheet'
import { Button } from '@/components/ui/button'
import { type DeadLetter, type RecentEvent, useApi } from '@/lib/api'
import { ago, clock, fmt, roughly } from '@/lib/format'
import { cn } from '@/lib/utils'

const LIMIT = 200
/** On a narrow page the time stands under the name, and what was sent only shows once an event is open. */
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_fit-content(55%)] gap-x-5 @3xl:grid-cols-[7.5rem_minmax(7rem,1fr)_minmax(8rem,1.3fr)_minmax(0,2fr)]'

const properties = (e: RecentEvent) => Object.entries(JSON.parse(e.properties || '{}') as Record<string, unknown>).map(([k, v]): [string, string] => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)])

/** How fast they arrive, from those of the last minute: "38 a second", "12 a minute". */
function pace(events: RecentEvent[]) {
  const at = events.map((e) => Date.parse(e.ingested_at))
  // The server's clock may be ahead of this one.
  const now = Math.max(Date.now(), at[0] ?? 0)
  const lately = at.filter((t) => t > now - 60_000)
  if (!lately.length) return null
  // A list that is full of them reaches back less than a minute.
  const seconds = lately.length === LIMIT ? Math.max(1, (now - lately.at(-1)!) / 1000) : 60
  return lately.length >= seconds ? `${fmt(Math.round(lately.length / seconds))} a second` : `${fmt(Math.round((lately.length / seconds) * 60))} a minute`
}

export function LivePage() {
  const search = useSearch({ from: '/live' })
  const navigate = useNavigate({ from: '/live' })
  const [paused, setPaused] = useState(false)
  // The event itself, not its id: it stays open when newer ones have pushed it off the list.
  const [open, setOpen] = useState<RecentEvent>()
  const { data, error } = useApi<{ events: RecentEvent[] }>('/v1/events/recent', { event_name: search.event, limit: LIMIT }, { refetchInterval: paused ? false : 2000 })
  const events = data?.events ?? []
  const speed = pace(events)
  const lost = useApi<{ dead_letters: DeadLetter[] }>('/v1/dead-letters', { limit: 300 }, { refetchInterval: 30_000 }).data?.dead_letters.filter((d) => Date.parse(d.failed_at) > Date.now() - 86_400_000) ?? []

  return (
    <>
      <PageBar title="Event stream" state={paused ? <State tone="grey">Paused</State> : speed ? <State tone="green"><span className="num">{speed}</span></State> : events[0] && `last one ${ago(events[0].ingested_at)}`}>
        <EventPicker label="Only this event" value={search.event} onChange={(v) => navigate({ search: { event: v }, replace: true })} anyLabel="Every event" />
        <Button variant="outline" size="sm" aria-pressed={paused} onClick={() => setPaused(!paused)}>
          {paused ? <Play /> : <Pause />}
          {paused ? 'Resume' : 'Pause'}
        </Button>
      </PageBar>
      <Beside className="gap-5" sheet={open && <Details key={open.event_id} event={open} onClose={() => setOpen(undefined)} />}>
        <ErrorBox error={error} />
        {lost.length > 0 && (
          <Link to="/dead-letters" className="flex items-baseline gap-2.5 rounded-xl bg-panel px-4 py-3 text-muted-foreground transition-colors hover:bg-fill">
            <Lamp tone="amber" />
            <span><span className="font-semibold text-foreground">{counted(lost)} could not be stored in the last day.</span> They are kept for 30 days, with the error and what was sent.</span>
          </Link>
        )}
        {!data ? !error && <Loading rows={14} /> : events.length === 0 ? (
          <Empty icon={<Broadcast />} title={`${search.event ? `No ${search.event}` : 'Nothing'} in the last 24 hours`}>Send an event to <code className="font-mono text-sm">/v1/events/batch</code>, and it shows here within seconds.</Empty>
        ) : (
          <div>
            <div className={cn(COLUMNS, 'h-9 items-center border-b border-input text-sm text-muted-foreground')} aria-hidden>
              <span className="@max-3xl:hidden">Arrived</span><span>Event</span><span>Person</span><span className="@max-3xl:hidden">What was sent with it</span>
            </div>
            <ul>
              {events.map((e) => (
                <li key={e.event_id} className="border-b duration-300 last:border-0 motion-safe:animate-in motion-safe:fade-in-0">
                  <button
                    type="button"
                    aria-expanded={open?.event_id === e.event_id}
                    onClick={() => setOpen(open?.event_id === e.event_id ? undefined : e)}
                    className={cn(COLUMNS, 'log-row -mx-3 min-h-11 w-[calc(100%+1.5rem)] items-center rounded-lg px-3 py-1.5 text-left text-muted-foreground hover:bg-row-hover aria-expanded:bg-fill')}
                  >
                    <time dateTime={e.ingested_at} className="num text-sm whitespace-nowrap @max-3xl:order-3">{clock(e.ingested_at)}</time>
                    <span className="truncate font-semibold text-foreground">{e.event_name}</span>
                    <span className="truncate">{e.user_id || e.anonymous_id || 'nobody'}</span>
                    <span className="truncate text-sm @max-3xl:hidden">{properties(e).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(', ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Beside>
    </>
  )
}

function Details({ event: e, onClose }: { event: RecentEvent; onClose: () => void }) {
  const person = e.user_id || e.anonymous_id
  const later = Date.parse(e.ingested_at) - Date.parse(e.timestamp)
  return (
    <SideSheet label="Event details" title={e.event_name} note={`Arrived ${clock(e.ingested_at)}`} actions={<CopyButton value={JSON.stringify({ ...e, properties: JSON.parse(e.properties || '{}') }, null, 2)} label="the event as JSON" className="-mt-1" />} onClose={onClose}>
      <Facts
        rows={[
          person && ['Person', <Link to="/people/$id" params={{ id: person }} className="font-medium underline decoration-faint underline-offset-3 hover:decoration-current">{person}</Link>],
          e.user_id && e.anonymous_id && ['Browser', <code className="font-mono text-xs">{e.anonymous_id}</code>],
          ['Happened', `${clock(e.timestamp)}${later >= 1000 ? `, ${roughly(later)} before it arrived` : ''}`],
          ['Event id', <code className="font-mono text-xs">{e.event_id}</code>],
        ]}
      />
      <SheetPart title="What was sent with it">
        <KeyValues
          entries={properties(e)}
          action={(k, v) => (
            <Button asChild variant="ghost" size="icon-xs" className="hover:bg-foreground/7"><Link to="/events" search={{ event: e.event_name, where: [`${k}:${v}`] }} aria-label={`Count those where ${k} is ${v}`} title="Count those like it"><Filter /></Link></Button>
          )}
        />
      </SheetPart>
      <Button asChild variant="outline" size="sm" className="justify-self-start bg-foreground/7 hover:bg-foreground/12"><Link to="/events" search={{ event: e.event_name }}>How often it happens</Link></Button>
    </SideSheet>
  )
}
