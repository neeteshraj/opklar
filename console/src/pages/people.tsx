import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { PersonReplaysLink } from '@/components/replay-links'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ArrowLeft, Copy, Search, Trash2, UserRound } from '@/components/icons'
import { DataTable, Empty, ErrorBox, Loading, Panel } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Input } from '@/components/ui/input'
import { ApiError, api, useApi } from '@/lib/api'
import { useCan } from '@/lib/session'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ago, clock, compact, duration, LEVEL_COLOR } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Person = { person: string; events: number; first_seen: string; last_seen: string; devices: number; last_event: string }
type Kind = 'event' | 'request' | 'log' | 'exception' | 'click' | 'page_error'
type Item = { kind: Kind; at: string; title: string; detail: string; service: string; trace_id: string; span_id: string; level: string; status: number; duration_ms: number; fingerprint: string; failed: boolean; session_id?: string }
type Timeline = { id: string; devices: string[]; first_seen: string | null; last_seen: string | null; counts: { events: number; requests: number; logs: number; exceptions: number; clicks: number; page_errors: number }; truncated: boolean; items: Item[] }

const KINDS: { kind: Kind; label: string; count: keyof Timeline['counts']; color: string }[] = [
  { kind: 'event', label: 'Events', count: 'events', color: 'var(--s1)' },
  { kind: 'request', label: 'Requests', count: 'requests', color: 'var(--s2)' },
  { kind: 'log', label: 'Logs', count: 'logs', color: 'var(--faint)' },
  { kind: 'exception', label: 'Errors', count: 'exceptions', color: 'var(--error)' },
  { kind: 'page_error', label: 'Page errors', count: 'page_errors', color: 'var(--s4)' },
  { kind: 'click', label: 'Rage, dead clicks', count: 'clicks', color: 'var(--warn)' },
]
const colorOf = (i: Item) => (i.kind === 'log' ? (LEVEL_COLOR[i.level] ?? 'var(--faint)') : i.kind === 'request' && i.failed ? 'var(--error)' : KINDS.find((k) => k.kind === i.kind)!.color)
/** Items further apart than this start a new session. */
const SESSION_GAP = 30 * 60_000

/** Who used the product in the range, most recent first. */
export function PeoplePage() {
  const range = useTimeRange('7d', '30d')
  const search = useSearch({ from: '/people' })
  const navigate = useNavigate({ from: '/people' })
  const [q, setQ] = useState('')
  const { data, error, isLoading } = useApi<{ people: Person[] }>('/v1/people', { from: iso(range.from), to: iso(range.to), q })
  const people = data?.people ?? []
  return (
    <>
      <PageBar title="People">
        <label className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="User or device id" aria-label="Find a person" className="h-7 w-60 pl-7 text-[12px]" />
        </label>
        <TimeRangePicker fallback="7d" max="30d" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <p className="max-w-3xl text-[12.5px] text-muted-foreground">
          Everyone who sent product events, anonymous devices joined to the user they signed in as. Open a person to see their events beside the requests, logs and errors your services recorded for them (spans and logs with <span className="num">enduser.id</span> or <span className="num">user.id</span>).
        </p>
        <ErrorBox error={error} />
        <Panel title={<>People <span className="num ml-1 text-faint">{people.length}{people.length === 200 ? '+' : ''}</span></>} bodyClassName="p-1">
          {isLoading ? (
            <Loading rows={6} />
          ) : (
            <DataTable
              rows={people}
              rowKey={(p) => p.person}
              initialSort={{ key: 'last', desc: true }}
              onRowClick={(p) => navigate({ to: '/people/$id', params: { id: p.person }, search: { range: search.range, from: search.from, to: search.to } })}
              empty={<Empty icon={<UserRound className="size-5" />} title={q ? 'Nobody matches' : 'Nobody yet'}>{q ? 'Try part of a user id, or a device id.' : 'People appear once your app sends product events with a user_id or an anonymous_id.'}</Empty>}
              columns={[
                {
                  key: 'person',
                  header: 'Person',
                  cell: (p) => (
                    <span className="flex items-center gap-2">
                      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-[10.5px] font-semibold text-accent-foreground uppercase">{p.person[0]}</span>
                      <span className="num max-w-[40ch] truncate">{p.person}</span>
                    </span>
                  ),
                  sort: (p) => p.person,
                },
                { key: 'events', header: 'Events', align: 'right', cell: (p) => compact(p.events), sort: (p) => p.events },
                { key: 'devices', header: 'Devices', align: 'right', cell: (p) => p.devices, sort: (p) => p.devices },
                { key: 'lastEvent', header: 'Last event', cell: (p) => <span className="num text-muted-foreground">{p.last_event || '–'}</span>, sort: (p) => p.last_event },
                { key: 'last', header: 'Last seen', align: 'right', cell: (p) => <span title={p.last_seen}>{ago(p.last_seen)}</span>, sort: (p) => p.last_seen },
                { key: 'first', header: 'First seen', align: 'right', cell: (p) => <span className="text-muted-foreground" title={p.first_seen}>{ago(p.first_seen)}</span>, sort: (p) => p.first_seen },
              ]}
            />
          )}
        </Panel>
      </div>
    </>
  )
}

/** One person: their events, requests, logs and errors, and what their replays noted, in one timeline split into sessions. */
export function PersonPage() {
  const { id } = useParams({ from: '/people/$id' })
  const search = useSearch({ from: '/people/$id' })
  const range = useTimeRange('7d', '30d')
  const { data, error, isLoading } = useApi<Timeline>(`/v1/people/${encodeURIComponent(id)}`, { from: iso(range.from), to: iso(range.to) })
  const [hidden, setHidden] = useState<Set<Kind>>(new Set())
  const items = useMemo(() => (data?.items ?? []).filter((i) => !hidden.has(i.kind)), [data, hidden])
  // Sessions: runs of items with no gap longer than SESSION_GAP, newest first.
  const sessions = useMemo(() => {
    const out: Item[][] = []
    for (const i of items) {
      const last = out.at(-1)
      if (last && Date.parse(last.at(-1)!.at) - Date.parse(i.at) <= SESSION_GAP) last.push(i)
      else out.push([i])
    }
    return out
  }, [items])
  const missing = error instanceof ApiError && error.status === 404
  const toggle = (k: Kind) => setHidden((h) => {
    const next = new Set(h)
    if (next.has(k)) next.delete(k)
    else next.add(k)
    return next
  })

  return (
    <>
      <PageBar
        back={
          <Link to="/people" search={{ range: search.range, from: search.from, to: search.to }} aria-label="All people" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={
          <span className="flex items-center gap-2">
            <span className="num">{data?.id ?? id}</span>
            <button
              type="button"
              aria-label="Copy id"
              className="text-faint hover:text-foreground"
              onClick={async () => {
                await navigator.clipboard.writeText(data?.id ?? id)
                toast.success('Id copied')
              }}
            >
              <Copy className="size-3.5" />
            </button>
          </span>
        }
      >
        <TimeRangePicker fallback="7d" max="30d" />
        <PersonReplaysLink person={data?.id ?? id} />
        <ErasePerson id={data?.id ?? id} />
      </PageBar>
      {!missing && error && <div className="px-4 pt-4"><ErrorBox error={error} /></div>}
      <div className="grid gap-3 p-4 xl:grid-cols-[300px_minmax(0,1fr)] xl:items-start">
        {isLoading ? (
          <Loading rows={10} />
        ) : !data ? (
          <Empty icon={<UserRound className="size-5" />} title={missing ? 'Nothing recorded for this person in the range' : 'This person could not be loaded'}>
            {missing && 'Try a longer range. Requests and logs count when your services set enduser.id or user.id.'}
          </Empty>
        ) : (
          <>
            <aside className="grid gap-3 xl:sticky xl:top-28">
              <Panel bodyClassName="grid gap-4 p-4">
                <div className="flex items-center gap-3">
                  <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-[16px] font-semibold text-primary-foreground uppercase">{data.id[0]}</span>
                  <div className="grid min-w-0">
                    <span className="num truncate text-[13px] font-medium" title={data.id}>{data.id}</span>
                    <span className="text-[11.5px] text-muted-foreground">{data.devices.length ? `${data.devices.length} ${data.devices.length === 1 ? 'device' : 'devices'}` : 'one id'}</span>
                  </div>
                </div>
                <dl className="grid grid-cols-[90px_1fr] gap-y-1.5 text-[12px]">
                  <dt className="text-muted-foreground">First seen</dt><dd>{data.first_seen ? clock(data.first_seen) : '–'}</dd>
                  <dt className="text-muted-foreground">Last seen</dt><dd>{data.last_seen ? `${ago(data.last_seen)}` : '–'}</dd>
                </dl>
                <div className="grid grid-cols-2 gap-2">
                  {KINDS.map((k) => {
                    const off = hidden.has(k.kind)
                    return (
                      <button key={k.kind} type="button" aria-pressed={!off} onClick={() => toggle(k.kind)} className={cn('grid gap-0.5 rounded-md border p-2 text-left transition-opacity hover:bg-secondary', off && 'opacity-40')}>
                        <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><i className="size-2 rounded-full" style={{ background: k.color }} />{k.label}</span>
                        <span className="num text-[17px]">{compact(data.counts[k.count])}</span>
                      </button>
                    )
                  })}
                </div>
                {data.devices.length > 0 && (
                  <div className="grid gap-1.5">
                    <span className="text-[11px] text-muted-foreground">Devices, before signing in</span>
                    {data.devices.slice(0, 8).map((d) => <span key={d} className="num truncate rounded-[4px] border px-1.5 py-0.5 text-[11px] text-muted-foreground" title={d}>{d}</span>)}
                  </div>
                )}
              </Panel>
            </aside>
            <div className="grid min-w-0 gap-3">
              <Panel bodyClassName="p-3">
                <Strip items={items} from={range.from} to={range.to} />
              </Panel>
              {data.truncated && <p className="text-[11.5px] text-muted-foreground">Only the latest 300 of some kinds are shown: pick a shorter range to see further back.</p>}
              {!items.length && <Panel><Empty title="Nothing of these kinds in the range" /></Panel>}
              {sessions.map((s) => (
                <Session key={s[0]!.at + s.length} items={s} />
              ))}
            </div>
          </>
        )}
      </div>
    </>
  )
}

/** When things happened across the range: a tick per item, coloured by kind. */
function Strip({ items, from, to }: { items: Item[]; from: number; to: number }) {
  const span = Math.max(1, to - from)
  return (
    <div className="grid gap-1.5">
      <div className="relative h-8 rounded-[4px] bg-secondary/60">
        {items.map((i, k) => (
          <i key={k} className="absolute top-1 bottom-1 w-[2px] rounded-full" style={{ left: `${((Date.parse(i.at) - from) / span) * 100}%`, background: colorOf(i), opacity: i.failed ? 1 : 0.75 }} title={`${clock(i.at)} · ${i.title}`} />
        ))}
      </div>
      <div className="num flex justify-between text-[10.5px] text-faint"><span>{clock(new Date(from).toISOString())}</span><span>{clock(new Date(to).toISOString())}</span></div>
    </div>
  )
}

/** One session: a header with its span and figures, then its items oldest last. */
function Session({ items }: { items: Item[] }) {
  const end = items[0]!.at
  const start = items.at(-1)!.at
  const errors = items.filter((i) => i.failed).length
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          Session <span className="num font-normal text-muted-foreground">{clock(start)} → {clock(end)}</span>
        </span>
      }
      actions={
        <span className="flex items-center gap-3 text-[11.5px] text-muted-foreground">
          <span>{duration(Date.parse(end) - Date.parse(start))}</span>
          <span>{items.length} items</span>
          {errors > 0 && <span className="text-error">{errors} failed</span>}
        </span>
      }
      bodyClassName="py-2"
    >
      <ol className="relative">
        <span className="absolute top-2 bottom-2 left-[104px] w-px bg-border" aria-hidden />
        {items.map((i, k) => <Row key={k} item={i} />)}
      </ol>
    </Panel>
  )
}

function Row({ item: i }: { item: Item }) {
  const body = (
    <>
      <span className="num w-[84px] shrink-0 pt-0.5 text-right text-[11px] text-faint">{new Date(i.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
      <span className="relative z-10 mt-1 size-2.5 shrink-0 rounded-full ring-4 ring-card" style={{ background: colorOf(i) }} />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2 text-[12.5px]">
          <span className="shrink-0 text-[10.5px] tracking-wide text-faint uppercase">{i.kind === 'exception' ? 'error' : i.kind === 'page_error' ? 'page error' : i.kind}</span>
          <span className={cn('min-w-0 truncate', i.kind === 'event' ? 'font-medium' : 'num', i.failed && 'text-error')}>{i.kind === 'request' && i.detail ? i.detail : i.title}</span>
          {i.kind === 'request' && (
            <span className="ml-auto flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
              {i.status > 0 && <span className={cn('num rounded-[3px] border px-1', i.status >= 500 ? 'border-error/40 text-error' : i.status >= 400 ? 'border-warn/40 text-warn' : '')}>{i.status}</span>}
              <span className="num">{duration(i.duration_ms)}</span>
            </span>
          )}
        </span>
        <span className="truncate text-[11.5px] text-muted-foreground">
          {i.kind === 'event' ? properties(i.detail) : i.kind === 'request' ? `${i.service} · ${i.title}` : i.kind === 'exception' ? `${i.service} · ${i.detail}` : i.session_id ? `${i.detail} · watch the replay` : i.service}
        </span>
      </span>
    </>
  )
  const cls = 'flex items-start gap-3 rounded-[4px] px-3 py-1.5'
  if (i.kind === 'exception' && i.fingerprint)
    return <li><Link to="/exceptions/$fingerprint" params={{ fingerprint: i.fingerprint }} className={cn(cls, 'hover:bg-row-hover')}>{body}</Link></li>
  if (i.session_id)
    return <li><Link to="/replays/$id" params={{ id: i.session_id }} search={{ at: i.at }} className={cn(cls, 'hover:bg-row-hover')}>{body}</Link></li>
  if (i.trace_id)
    return <li><Link to="/traces/$traceId" params={{ traceId: i.trace_id }} search={{ span: i.span_id || undefined }} className={cn(cls, 'hover:bg-row-hover')}>{body}</Link></li>
  return <li className={cls}>{body}</li>
}

/** An event's properties, as a short line: key=value, the first few. */
function properties(json: string) {
  try {
    const p = JSON.parse(json) as Record<string, unknown>
    const pairs = Object.entries(p).slice(0, 5).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    return pairs.length ? pairs.join('  ') : 'no properties'
  } catch {
    return ''
  }
}

const WHERE: Record<string, string> = { raw_events: 'product events', identities: 'device links', spans: 'requests', logs: 'log lines', exceptions: 'exceptions', replay_chunks: 'parts of session replays' }

/** A right-to-erasure request: everything stored about the person, under every id linked to them, gone. */
function ErasePerson({ id }: { id: string }) {
  const allowed = useCan('people:erase')
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  if (!allowed) return null
  const erase = async () => {
    setBusy(true)
    try {
      const done = await api<{ ids: number; removed: Record<string, number> }>(`/v1/people/${encodeURIComponent(id)}`, {}, { method: 'DELETE' })
      const parts = Object.entries(done.removed).filter(([, n]) => n > 0).map(([t, n]) => `${compact(n)} ${WHERE[t] ?? t}`)
      toast.success(`Erased: ${parts.join(', ')}`, { duration: 8000 })
      setOpen(false)
      navigate({ to: '/people' })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button size="sm" variant="outline" className="h-7 gap-1.5 text-error hover:text-error" onClick={() => setOpen(true)}>
        <Trash2 className="size-3.5" /> Erase
      </Button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); setTyped('') }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Erase this person</DialogTitle>
            <DialogDescription>
              Deletes everything stored about them, under this id and every device id linked to it: product events, the requests and logs your services tagged with them, and the exceptions they hit. It cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 text-[12.5px]">
            <p className="text-muted-foreground">Stop your apps sending data about them first: anything sent afterwards is stored again. The audit log records the erasure, with the id only as a hash.</p>
            <label className="grid gap-1.5">
              <span>Type <span className="num rounded border bg-background px-1">{id}</span> to confirm</span>
              <Input value={typed} onChange={(e) => setTyped(e.target.value)} className="num h-9" autoFocus aria-label="Type the id to confirm" />
            </label>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="destructive" disabled={typed !== id || busy} onClick={erase}>{busy ? 'Erasing…' : 'Erase everything'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
