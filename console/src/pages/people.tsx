import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { Fragment, type ReactNode, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { TimeSeries } from '@/components/chart'
import { FilterBar, FilterMenu, SearchField } from '@/components/filters'
import { Bug, ChevronRight, Copy, CursorClick, type Icon, MonitorPlay, MoreHorizontal, Network, Play, ScrollText, Target, Trash2, UserRound, Zap } from '@/components/icons'
import { ChartSkeleton, DataTable, Empty, ErrorBox, Field, Lamp, Loading, Once, Panel, Stat, StatStrip, State } from '@/components/kit'
import { many, standOfVisits, type Wrong, Wrongs, wrongsOf } from '@/components/replay-kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { ApiError, api, useApi } from '@/lib/api'
import { formatTime } from '@/lib/display'
import { ago, clock, compact, duration, hour, moment, roughly, when } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'
import { badOf, folded, isRage, type Item, type Kind, visitsOf } from './people-visits'

type Seen = { person: string; events: number; replays?: number; first_seen: string; last_seen: string; devices: number; last_event: string }
type Count = 'events' | 'requests' | 'logs' | 'exceptions' | 'clicks' | 'page_errors'
type Timeline = { id: string; devices: string[]; first_seen: string | null; last_seen: string | null; counts: Record<Count, number>; truncated: boolean; items: Item[] }
type Range = { from: number; to: number }

/** The server sends no more than this many people, and of one person no more than this many things of a kind. */
const MOST = { people: 200, things: 300 }

/** Who used the product in the range, those seen last first. */
export function PeoplePage() {
  const range = useTimeRange('7d', '30d')
  const search = useSearch({ from: '/people' })
  const navigate = useNavigate({ from: '/people' })
  const [q, setQ] = useState('')
  const found = useApi<{ people: Seen[] }>('/v1/people', { from: iso(range.from), to: iso(range.to), q })
  const people = found.data?.people ?? []
  const open = (p: Seen) => ({ to: '/people/$id', params: { id: p.person }, search: { range: search.range, from: search.from, to: search.to } }) as const
  return (
    <>
      <PageBar title="People" state={people.length > 0 && (people.length === MOST.people ? `The ${MOST.people} seen last` : people.length === 1 ? '1 person' : `${people.length} people`)}>
        <TimeRangePicker fallback="7d" max="30d" />
      </PageBar>
      <div className="page gap-6">
        <FilterBar><SearchField value={q} onChange={setQ} placeholder="User or device id" label="Find a person" className="w-72" /></FilterBar>
        <Once of={[found]} rows={12}>
          <DataTable
            rows={people}
            rowKey={(p) => p.person}
            initialSort={{ key: 'last', desc: true }}
            onRowClick={(p) => navigate(open(p))}
            empty={
              q ? (
                <Empty icon={<UserRound />} title="Nobody matches">Try part of a user id, or a device id.</Empty>
              ) : (
                <Empty icon={<UserRound />} title="Nobody in this period">
                  People appear once your app sends product events with a <code className="font-mono text-sm">user_id</code> or an <code className="font-mono text-sm">anonymous_id</code>, or records visits. Their page shows what they did beside the requests, logs and errors your services recorded for them.
                </Empty>
              )
            }
            columns={[
              {
                key: 'person',
                header: 'Person',
                cell: (p) => (
                  <span className="flex items-center gap-3">
                    <Avatar user={{ id: p.person, name: p.person }} className="size-6 bg-fill text-xs text-foreground" />
                    <Link {...open(p)} tabIndex={-1} onClick={(e) => e.stopPropagation()} className="max-w-[24ch] truncate sm:max-w-[40ch]" title={p.person}>{p.person}</Link>
                  </span>
                ),
                sort: (p) => p.person,
              },
              { key: 'did', header: 'Last did', cell: (p) => <span className="block max-w-[28ch] truncate" title={p.last_event}>{p.last_event || '–'}</span>, sort: (p) => p.last_event },
              { key: 'events', header: 'Events', align: 'right', cell: (p) => compact(p.events), sort: (p) => p.events },
              // Only where visits are recorded.
              ...(people.some((p) => p.replays) ? [{ key: 'replays', header: 'Replays', align: 'right' as const, cell: (p: Seen) => compact(p.replays), sort: (p: Seen) => p.replays ?? 0 }] : []),
              { key: 'devices', header: 'Devices', align: 'right', cell: (p) => p.devices, sort: (p) => p.devices },
              { key: 'first', header: 'First seen', align: 'right', cell: (p) => <span title={clock(p.first_seen)}>{ago(p.first_seen)}</span>, sort: (p) => p.first_seen },
              { key: 'last', header: 'Last seen', align: 'right', cell: (p) => <span title={clock(p.last_seen)}>{ago(p.last_seen)}</span>, sort: (p) => p.last_seen },
            ]}
          />
        </Once>
      </div>
    </>
  )
}

// ---------- one person ----------

const KINDS: { value: Kind; label: string; count: Count }[] = [
  { value: 'event', label: 'Events', count: 'events' },
  { value: 'request', label: 'Requests', count: 'requests' },
  { value: 'log', label: 'Log lines', count: 'logs' },
  { value: 'exception', label: 'Errors', count: 'exceptions' },
  { value: 'page_error', label: 'Errors on the page', count: 'page_errors' },
  { value: 'click', label: 'Rage and dead clicks', count: 'clicks' },
]

/** What went wrong among these. The error lines in the log repeat what else failed: they count where nothing else tells of it. */
function wrongsIn(items: Item[]): Wrong[] {
  const bad = items.filter(badOf)
  const of = (...kinds: Kind[]) => bad.filter((i) => kinds.includes(i.kind))
  const rage = of('click').filter(isRage).length
  const wrongs = wrongsOf({ rage, dead: of('click').length - rage, errors: of('exception', 'page_error').length, failed: of('request') })
  const lines = of('log').filter((i) => i.failed).length
  return lines && wrongs[0]?.tone !== 'red' ? [{ n: lines, what: 'logged error', tone: 'red' }, ...wrongs] : wrongs
}

export function PersonPage() {
  const { id } = useParams({ from: '/people/$id' })
  // Each person anew: while one loads, what is known of the last one must not stand under their name.
  return <Person key={id} id={id} />
}

/** One person: who they are, when they were here, and what they did, beside what the servers did for them. */
function Person({ id }: { id: string }) {
  const range = useTimeRange('7d', '30d')
  const { data, error } = useApi<Timeline>(`/v1/people/${encodeURIComponent(id)}`, { from: iso(range.from), to: iso(range.to) })
  const [kinds, setKinds] = useState<string[]>()
  const visits = useMemo(() => visitsOf(data?.items ?? []).map((items) => ({ items, wrongs: wrongsIn(items) })), [data])
  const stand = error ? null : standOfVisits(visits.map((v) => v.wrongs), data?.truncated ? visits.length : undefined)
  const nobody = error instanceof ApiError && error.status === 404
  // Somebody the server knows who left nothing here but, it may be, a recording.
  const quiet = data?.items.length === 0
  // A device that is known to be somebody's opens as them.
  const who = data?.id ?? id
  return (
    <>
      {/* On a phone an address breaks after its @: a page about someone says who in full. */}
      <PageBar title={<span title={who} className="max-sm:line-clamp-2 max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere]">{who.split('@').map((part, i) => <Fragment key={i}>{i > 0 && <>@<wbr /></>}{part}</Fragment>)}</span>} state={stand && <State tone={stand.tone}>{stand.words}</State>}>
        <Button asChild variant="outline" size="sm">
          <Link to="/replays" search={{ person: who, ...(range.preset ? { range: range.preset } : { from: iso(range.from), to: iso(range.to) }) }}><MonitorPlay /> Replays</Link>
        </Button>
        <More id={who} />
        <TimeRangePicker fallback="7d" max="30d" />
      </PageBar>
      <div className="page @container gap-9">
        {nobody || quiet ? (
          <Empty icon={<UserRound />} title={nobody ? 'Nothing recorded for this person in this period' : 'No events, requests or errors in this period'}>
            {quiet && 'If they were here, their replays show it. '}Try a longer range. Requests and logs count when your services set <code className="font-mono text-sm">enduser.id</code> or <code className="font-mono text-sm">user.id</code>.
          </Empty>
        ) : (
          <ErrorBox error={error} />
        )}
        {data && !nobody && !quiet ? (
          <>
            <Who data={data} visits={visits.length} />
            <Days data={data} range={range} />
            <Panel title="What they did" actions={<FilterMenu label="Kind" value={kinds} onChange={setKinds} options={KINDS.filter((k) => data.counts[k.count]).map(({ value, label, count }) => ({ value, label, count: data.counts[count] }))} />}>
              <div className="grid grid-cols-[minmax(0,1fr)] gap-9">
                {visits.map((v) => <Visit key={v.items[0]!.at} {...v} kinds={kinds} />)}
              </div>
              {kinds && !data.items.some((i) => kinds.includes(i.kind)) && <Empty slim title="Nothing of that kind in this period" />}
            </Panel>
          </>
        ) : (
          !data && !error && (
            <>
              <div className="grid gap-7">
                <div className="placeholder my-1 h-3 w-80 max-w-full rounded-full" />
                <StatStrip loading>{['Visits', 'Events', 'Requests', 'Errors', 'Rage and dead clicks', 'Log lines'].map((l) => <Stat key={l} label={l} value="" />)}</StatStrip>
              </div>
              <ChartSkeleton height={88} />
              <Loading rows={8} />
            </>
          )
        )}
      </div>
    </>
  )
}

const Fact = ({ children }: { children: ReactNode }) => <span className="num font-semibold text-foreground">{children}</span>

/** Since when they are here and under which ids, in one line; then how much of each there was. */
function Who({ data: { first_seen, last_seen, devices, counts, items, truncated }, visits }: { data: Timeline; visits: number }) {
  const failed = items.filter((i) => i.kind === 'request' && badOf(i)).length
  const errors = counts.exceptions + counts.page_errors
  // At its most a count says how many were sent, not how many there were.
  const upTo = (...n: number[]) => `${compact(n.reduce((a, b) => a + b))}${n.some((x) => x >= MOST.things) ? '+' : ''}`
  return (
    <section aria-label="Who they are" className="grid grid-cols-[minmax(0,1fr)] gap-7">
      <p className="flex flex-wrap items-baseline gap-x-7 gap-y-1.5 text-muted-foreground">
        {last_seen && <span title={clock(last_seen)}>last seen <Fact>{ago(last_seen)}</Fact></span>}
        {first_seen && <span title={clock(first_seen)}>first seen in this period <Fact>{moment(first_seen)}</Fact></span>}
        {devices.length > 0 && (
          <span className="[overflow-wrap:anywhere]" title={devices.join('\n')}>
            before signing in <code className="font-mono text-xs text-foreground">{devices.slice(0, 8).join(', ')}</code>{devices.length > 8 && ` and ${devices.length - 8} more`}
          </span>
        )}
      </p>
      <StatStrip>
        <Stat label="Visits" value={`${compact(visits)}${truncated ? '+' : ''}`} />
        <Stat label="Events" value={upTo(counts.events)} />
        <Stat label="Requests" value={upTo(counts.requests)} hint={failed ? `${compact(failed)} failed` : counts.requests > 0 && counts.requests < MOST.things && 'none failed'} />
        <Stat label="Errors" value={upTo(counts.exceptions, counts.page_errors)} tone={errors ? 'error' : undefined} hint={errors > 0 && counts.page_errors > 0 ? `${compact(counts.page_errors)} of them on the page` : undefined} />
        <Stat label="Rage and dead clicks" value={upTo(counts.clicks)} tone={items.some(isRage) ? 'error' : counts.clicks ? 'warn' : undefined} />
        <Stat label="Log lines" value={upTo(counts.logs)} />
      </StatStrip>
    </section>
  )
}

const STEPS = [60, 300, 900, 3600, 10_800, 21_600]

/** The days: when they were here, and when it went wrong. */
function Days({ data: { items, truncated }, range: { from, to } }: { data: Timeline; range: Range }) {
  const { times, series } = useMemo(() => {
    const step = STEPS.find((s) => (to - from) / 1000 / s <= 125) ?? STEPS.at(-1)!
    const first = Math.floor(from / 1000 / step)
    const times = Array.from({ length: Math.ceil(to / 1000 / step) - first }, (_, i) => (first + i) * step)
    const of = (label: string, color: string, bad?: 'red' | 'amber') => {
      const values: number[] = times.map(() => 0)
      for (const i of items) {
        const at = Math.floor(Date.parse(i.at) / 1000 / step) - first
        if (badOf(i) === bad && at in values) values[at]!++
      }
      return { label, color, values }
    }
    const series = [of('Went wrong', 'var(--red)', 'red'), of('Worth a look', 'var(--amber)', 'amber'), of('Everything else', 'var(--bar)')]
    return { times, series: series.filter((s) => s.values.some(Boolean)) }
  }, [items, from, to])
  return (
    <section aria-label="When they were here">
      <TimeSeries times={times} series={series} height={88} quiet bars sums format={(v) => compact(v)} />
      {truncated && <p className="pt-2 text-sm text-muted-foreground">Of each kind only the latest {MOST.things} are here. A shorter range has all of them.</p>}
    </section>
  )
}

/** "Today", "Yesterday", then "Thu, Dec 17". */
function dayName(at: string) {
  const said = when(at)
  return said === hour(at) ? 'Today' : said === 'Yesterday' ? said : formatTime(Date.parse(at), { weekday: 'short', month: 'short', day: 'numeric' })
}

/** One visit: when, for how long and what went wrong on the left, and what happened in its order. `kinds` leaves only those. */
function Visit({ items, wrongs, kinds }: { items: Item[]; wrongs: Wrong[]; kinds?: string[] }) {
  const shown = kinds ? items.filter((i) => kinds.includes(i.kind)) : folded(items)
  if (!shown.length) return null
  const [start, end] = [items[0]!.at, items.at(-1)!.at]
  const long = Date.parse(end) - Date.parse(start)
  const name = `${dayName(start)}, ${hour(start)}`
  return (
    <section aria-label={name} className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-1.5 @3xl:grid-cols-[11rem_minmax(0,1fr)]">
      <header className="flex items-start gap-3 self-start pt-1.5 @3xl:sticky @3xl:top-20">
        <Lamp tone={wrongs[0]?.tone ?? 'grey'} says={wrongs.length ? 'went wrong' : undefined} className="mt-[5.5px]" />
        <div className="min-w-0 text-muted-foreground">
          <h3 className="num font-semibold text-foreground">{name}</h3>
          <p className="num">{long >= 60_000 && `${roughly(long)}, `}{many(items.length, 'step')}</p>
          {wrongs.length > 0 && <p><Wrongs of={wrongs} /></p>}
        </div>
      </header>
      <ol className="-mx-3 min-w-0">
        {shown.map((x, k) => (Array.isArray(x) ? <Fold key={k} items={x} /> : <Row key={k} item={x} />))}
      </ol>
    </section>
  )
}

const LINE = 'grid grid-cols-[auto_1rem_minmax(0,1fr)] items-baseline gap-x-3.5 rounded-lg px-3 py-1.5'
const At = ({ at }: { at: string }) => <time dateTime={at} title={clock(at)} className="num text-sm text-muted-foreground">{formatTime(Date.parse(at), { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>

/** What the servers did while all went well, in one line; pressed, each of them. */
function Fold({ items }: { items: Item[] }) {
  const [open, setOpen] = useState(false)
  const requests = items.filter((i) => i.kind === 'request')
  const lines = items.length - requests.length
  return (
    <>
      <li>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(LINE, 'w-full text-left text-muted-foreground hover:bg-row-hover')}>
          <At at={items[0]!.at} />
          <ChevronRight className={cn('translate-y-0.5 self-start transition-transform', open && 'rotate-90')} />
          <span className="num">
            {[requests.length && many(requests.length, 'request'), lines && many(lines, 'log line')].filter(Boolean).join(' and ')}
            {requests.length > 1 && `, the slowest took ${duration(Math.max(...requests.map((i) => i.duration_ms)))}`}
          </span>
        </button>
      </li>
      {open && items.map((i, k) => <Row key={k} item={i} />)}
    </>
  )
}

const ICON: Record<Kind, Icon> = { event: CursorClick, request: Network, log: ScrollText, exception: Bug, page_error: Bug, click: Target }

/** A thing in words, and quietly what belongs to it. */
function said(i: Item): { words: ReactNode; more: string } {
  if (i.kind === 'event') return { words: <span className="font-semibold" title={i.title}>{i.title === '$identify' ? 'Signed in' : i.title}</span>, more: properties(i.detail) }
  if (i.kind === 'request') return { words: i.detail || i.title, more: i.detail && i.detail !== i.title ? `${i.service}, ${i.title}` : i.service }
  if (i.kind === 'exception') return { words: `${i.title}${i.detail && `: ${i.detail}`}`, more: i.service }
  if (i.kind === 'log') return { words: <code className="font-mono text-xs">{i.title}</code>, more: i.service }
  return { words: i.title, more: `on ${i.detail}` }
}

function Row({ item: i }: { item: Item }) {
  const bad = badOf(i)
  const { words, more } = said(i)
  const Glyph = isRage(i) ? Zap : ICON[i.kind]
  const line = (
    <>
      <At at={i.at} />
      <Glyph className="translate-y-0.5 self-start" />
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-5">
        <span className="line-clamp-3 min-w-0 flex-1 basis-52 [overflow-wrap:anywhere]">
          <span className={bad && (bad === 'red' ? 'text-error' : 'text-warn')}>{words}</span> <span className="ml-1.5 text-muted-foreground">{more}</span>
        </span>
        {i.kind === 'request' && (
          <span className="num flex gap-4 text-muted-foreground">
            {i.status > 0 && <span className={bad && (bad === 'red' ? 'text-error' : 'text-warn')}>{i.status}</span>}
            <span className="text-right @md:min-w-16">{duration(i.duration_ms)}</span>
          </span>
        )}
        {i.session_id && <span className={buttonVariants({ variant: 'outline', size: 'xs', className: '-my-1' })}><Play className="size-3" /> Watch</span>}
      </span>
    </>
  )
  const link = cn(LINE, 'hover:bg-row-hover')
  if (i.kind === 'exception' && i.fingerprint) return <li><Link to="/exceptions/$fingerprint" params={{ fingerprint: i.fingerprint }} className={link}>{line}</Link></li>
  if (i.session_id) return <li><Link to="/replays/$id" params={{ id: i.session_id }} search={{ at: i.at }} className={link}>{line}</Link></li>
  if (i.trace_id) return <li><Link to="/traces/$traceId" params={{ traceId: i.trace_id }} search={{ span: i.span_id || undefined }} className={link}>{line}</Link></li>
  return <li className={LINE}>{line}</li>
}

/** What was sent with an event, the first few: "from osl, to bgo". */
function properties(json: string) {
  try {
    return Object.entries(JSON.parse(json) as Record<string, unknown>).slice(0, 5).map(([k, v]) => `${k} ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ')
  } catch {
    return ''
  }
}

// ---------- what one rarely does with a person ----------

function More({ id }: { id: string }) {
  const canErase = useCan('people:erase')
  const [erasing, setErasing] = useState(false)
  const copy = () => navigator.clipboard.writeText(id).then(() => toast.success('Id copied'), (e: Error) => toast.error(e.message))
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="outline" size="icon-sm" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem onSelect={copy}><Copy /> Copy the id</DropdownMenuItem>
          {canErase && <><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={() => setErasing(true)}><Trash2 /> Erase this person</DropdownMenuItem></>}
        </DropdownMenuContent>
      </DropdownMenu>
      {canErase && <Erase id={id} open={erasing} onClose={() => setErasing(false)} />}
    </>
  )
}

const WHERE: Record<string, string> = { raw_events: 'product event', identities: 'device link', spans: 'request', logs: 'log line', exceptions: 'exception', replay_chunks: 'replay part' }

/** A right-to-erasure request: everything stored about the person, under every id linked to them, gone. */
function Erase({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
  const navigate = useNavigate()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => {
    setTyped('')
    onClose()
  }
  const erase = async () => {
    setBusy(true)
    try {
      const done = await api<{ ids: number; removed: Record<string, number> }>(`/v1/people/${encodeURIComponent(id)}`, {}, { method: 'DELETE' })
      const parts = Object.entries(done.removed).filter(([, n]) => n > 0).map(([t, n]) => many(n, WHERE[t] ?? t))
      toast.success(`Erased: ${parts.join(', ')}`, { duration: 8000 })
      close()
      navigate({ to: '/people' })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Erase this person</DialogTitle>
          <DialogDescription>
            Deletes everything stored about them, under this id and every device id linked to it: product events, session replays, the requests and logs your services tagged with them, and the exceptions they hit. It cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <p className="text-pretty text-muted-foreground">Stop your apps sending data about them first: anything sent afterwards is stored again. The audit log records the erasure, with the id only as a hash.</p>
        <Field label={<>Type <code className="rounded-sm bg-fill px-1.5 py-0.5 font-mono text-xs [overflow-wrap:anywhere]">{id}</code> to confirm</>}>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} className="font-mono text-sm" autoFocus aria-label="Type the id to confirm" />
        </Field>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button variant="destructive" disabled={typed !== id || busy} onClick={erase}>{busy ? 'Erasing…' : 'Erase everything'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
