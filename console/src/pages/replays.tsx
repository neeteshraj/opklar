import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Replayer } from 'rrweb'
import 'rrweb/dist/style.css'
import { ArrowLeft, Pause, Play, Waypoints } from '@/components/icons'
import { type Column, DataTable, Empty, ErrorBox, Loading, Panel, Segmented } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Switch } from '@/components/kit'
import { Input } from '@/components/ui/input'
import { useApi } from '@/lib/api'
import { clock, duration } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Session = { session_id: string; started_at: string; ended_at: string; user_id: string; anonymous_id: string; url: string; user_agent: string; chunks: number; clicks: number; errors: number; requests: number; rage_clicks: number; dead_clicks: number; bytes: number; duration_ms: number }
type Frustration = { at: number; kind: 'rage' | 'dead'; target: string; text: string; url: string }
type FrustratedElement = { kind: 'rage' | 'dead'; target: string; text: string; path: string; n: number; sessions: number; last_at: string; session_id: string; at: string }
type Request = { at: number; method: string; url: string; status: number; duration_ms: number; trace_id?: string }
type PageError = { at: number; message: string }
type Chunk = { events: { timestamp: number; type: number; data?: { width?: number; height?: number; href?: string } }[]; requests: Request[]; errors: PageError[]; frustrations?: Frustration[] }

/** A path and query, without the site, for lists: "/cart?step=2". */
function pathOf(url: string) {
  try {
    const u = new URL(url)
    return `${u.pathname}${u.search}`
  } catch {
    return url
  }
}
function browserOf(ua: string) {
  const name = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${name} on ${os}` : name
}
const mmss = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`

// ---------- the list ----------

export function ReplaysPage() {
  const search = useSearch({ from: '/replays' })
  const navigate = useNavigate({ from: '/replays' })
  const range = useTimeRange('24h', '30d')
  const [person, setPerson] = useState(search.person ?? '')
  const errorsOnly = !!search.errors
  const frustratedOnly = !!search.frustrated
  const view = search.view ?? 'sessions'
  const { data, error, isLoading } = useApi<{ sessions: Session[] }>(view === 'sessions' ? '/v1/replays' : null, { from: iso(range.from), to: iso(range.to), person: search.person ?? '', errors: String(errorsOnly), frustrated: String(frustratedOnly) })
  const sessions = data?.sessions ?? []

  const columns: Column<Session>[] = [
    { key: 'when', header: 'When', cell: (s) => <span className="num text-muted-foreground">{clock(s.started_at)}</span>, sort: (s) => s.started_at, width: '170px' },
    {
      key: 'who',
      header: 'Who',
      cell: (s) => (
        <span className="grid min-w-0">
          <span className="truncate">{s.user_id || <span className="text-muted-foreground">anonymous</span>}</span>
          <span className="truncate text-[11.5px] text-faint">{browserOf(s.user_agent)}</span>
        </span>
      ),
      sort: (s) => s.user_id || s.anonymous_id,
    },
    { key: 'page', header: 'Entry page', cell: (s) => <span className="num truncate text-muted-foreground">{pathOf(s.url)}</span> },
    { key: 'length', header: 'Length', cell: (s) => <span className="num">{mmss(s.duration_ms)}</span>, sort: (s) => s.duration_ms, align: 'right', width: '80px' },
    { key: 'clicks', header: 'Clicks', cell: (s) => <span className="num text-muted-foreground">{s.clicks}</span>, sort: (s) => s.clicks, align: 'right', width: '70px' },
    { key: 'requests', header: 'Requests', cell: (s) => <span className="num text-muted-foreground">{s.requests}</span>, sort: (s) => s.requests, align: 'right', width: '90px' },
    { key: 'errors', header: 'Errors', cell: (s) => <span className={cn('num', s.errors ? 'text-error' : 'text-faint')}>{s.errors}</span>, sort: (s) => s.errors, align: 'right', width: '70px' },
    {
      key: 'frustration',
      header: 'Rage · dead',
      cell: (s) => (
        <span className="num">
          <span className={s.rage_clicks ? 'text-warn' : 'text-faint'}>{s.rage_clicks}</span>
          <span className="text-faint"> · </span>
          <span className={s.dead_clicks ? 'text-foreground' : 'text-faint'}>{s.dead_clicks}</span>
        </span>
      ),
      sort: (s) => s.rage_clicks * 2 + s.dead_clicks,
      align: 'right',
      width: '100px',
    },
  ]

  return (
    <>
      <PageBar title="Replays">
        <TimeRangePicker fallback="24h" max="30d" />
      </PageBar>
      <div className="grid gap-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented label="View" value={view} onChange={(v) => navigate({ search: (s) => ({ ...s, view: v === 'sessions' ? undefined : v }) })} options={[{ value: 'sessions', label: 'Sessions' }, { value: 'frustration', label: 'Frustration' }]} />
          {view === 'sessions' && (
          <>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              navigate({ search: (s) => ({ ...s, person: person.trim() || undefined }) })
            }}
          >
            <Input value={person} onChange={(e) => setPerson(e.target.value)} placeholder="A person: user or device id" className="h-8 w-64 text-[12.5px]" aria-label="Filter by person" />
          </form>
          <label className="flex items-center gap-2 text-[12.5px]">
            <Switch on={errorsOnly} onChange={(v) => navigate({ search: (s) => ({ ...s, errors: v || undefined }) })} label="Only sessions with errors" />
            Only sessions with errors
          </label>
          <label className="flex items-center gap-2 text-[12.5px]">
            <Switch on={frustratedOnly} onChange={(v) => navigate({ search: (s) => ({ ...s, frustrated: v || undefined }) })} label="Only sessions with rage or dead clicks" />
            Only rage or dead clicks
          </label>
          </>
          )}
        </div>
        {view === 'frustration' ? <FrustrationView from={range.from} to={range.to} /> : (
        <>
        <ErrorBox error={error} />
        <Panel bodyClassName="p-0">
          {isLoading ? (
            <Loading rows={8} />
          ) : (
            <DataTable
              rows={sessions}
              columns={columns}
              rowKey={(s) => s.session_id}
              onRowClick={(s) => navigate({ to: '/replays/$id', params: { id: s.session_id } })}
              empty={
                <Empty icon={<Play className="size-5" />} title="No recordings in this period">
                  Add Oriel&apos;s replay script to your web app (Settings, Connect data, Session replay) and each visit is recorded, with every form field masked, and linked to the traces of the requests it made.
                </Empty>
              }
            />
          )}
        </Panel>
        </>
        )}
      </div>
    </>
  )
}

/** The elements people fought with: rage clicks and dead clicks, most first, each with a replay to watch. */
function FrustrationView({ from, to }: { from: number; to: number }) {
  const { data, error, isLoading } = useApi<{ elements: FrustratedElement[] }>('/v1/replays/frustration', { from: iso(from), to: iso(to) })
  const columns: Column<FrustratedElement>[] = [
    {
      key: 'kind',
      header: 'What',
      cell: (e) => <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', e.kind === 'rage' ? 'bg-warn/15 text-warn' : 'bg-secondary text-muted-foreground')}>{e.kind === 'rage' ? 'Rage clicks' : 'Dead clicks'}</span>,
      sort: (e) => e.kind,
      width: '120px',
    },
    {
      key: 'element',
      header: 'Element',
      cell: (e) => (
        <span className="grid min-w-0">
          <span className="truncate">{e.text ? `“${e.text}”` : <span className="text-muted-foreground">no text</span>}</span>
          <span className="num truncate text-[11.5px] text-faint" title={e.target}>{e.target}</span>
        </span>
      ),
    },
    { key: 'page', header: 'Page', cell: (e) => <span className="num truncate text-muted-foreground">{e.path || '/'}</span>, width: '220px' },
    { key: 'n', header: 'Clicks', cell: (e) => <span className="num">{e.n}</span>, sort: (e) => e.n, align: 'right', width: '80px' },
    { key: 'sessions', header: 'Sessions', cell: (e) => <span className="num text-muted-foreground">{e.sessions}</span>, sort: (e) => e.sessions, align: 'right', width: '90px' },
    { key: 'last', header: 'Last', cell: (e) => <span className="text-muted-foreground">{clock(e.last_at)}</span>, sort: (e) => e.last_at, align: 'right', width: '170px' },
    {
      key: 'watch',
      header: '',
      cell: (e) => (
        <Link to="/replays/$id" params={{ id: e.session_id }} search={{ at: e.at }} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] text-muted-foreground hover:text-foreground">
          <Play className="size-3" /> Watch
        </Link>
      ),
      width: '90px',
    },
  ]
  return (
    <>
      <ErrorBox error={error} />
      <Panel bodyClassName="p-0">
        {isLoading ? (
          <Loading rows={6} />
        ) : (
          <DataTable
            rows={data?.elements ?? []}
            columns={columns}
            rowKey={(e) => `${e.kind}${e.target}${e.path}`}
            initialSort={{ key: 'n', desc: true }}
            empty={
              <Empty icon={<Play className="size-5" />} title="No rage or dead clicks in this period">
                Rage clicks are three or more quick clicks in one spot; dead clicks are clicks on a button or link after which nothing changes. The replay script finds both as they happen.
              </Empty>
            }
          />
        )}
      </Panel>
    </>
  )
}

// ---------- one session ----------

/** base64 gzipped JSON to the chunk, in the browser. */
async function unpack(payload: string): Promise<Chunk> {
  const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return JSON.parse(await new Response(stream).text()) as Chunk
}

export function ReplayPage() {
  const { id } = useParams({ from: '/replays/$id' })
  const { at } = useSearch({ from: '/replays/$id' })
  const { data, error } = useApi<{ chunks: { payload: string }[]; truncated: boolean }>(`/v1/replays/${id}`)
  const [recording, setRecording] = useState<{ events: Chunk['events']; requests: Request[]; errors: PageError[]; frustrations: Frustration[] } | null>(null)
  const [unpackError, setUnpackError] = useState<string | null>(null)

  useEffect(() => {
    if (!data) return
    let gone = false
    Promise.all(data.chunks.map((c) => unpack(c.payload)))
      .then((chunks) => {
        if (gone) return
        const events = chunks.flatMap((c) => c.events).sort((a, b) => a.timestamp - b.timestamp)
        setRecording({ events, requests: chunks.flatMap((c) => c.requests ?? []).sort((a, b) => a.at - b.at), errors: chunks.flatMap((c) => c.errors ?? []).sort((a, b) => a.at - b.at), frustrations: chunks.flatMap((c) => c.frustrations ?? []).sort((a, b) => a.at - b.at) })
      })
      .catch((e: Error) => setUnpackError(e.message))
    return () => {
      gone = true
    }
  }, [data])

  return (
    <>
      <PageBar
        back={
          <Link to="/replays" aria-label="All replays" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={<span className="num">{id}</span>}
      />
      <div className="p-4">
        <ErrorBox error={error ?? (unpackError ? new Error(unpackError) : null)} />
        {!recording ? !error && <Loading rows={10} /> : recording.events.length < 2 ? <Empty title="This recording has nothing to play yet" /> : <Player {...recording} truncated={!!data?.truncated} startAt={at ? Date.parse(at) : undefined} />}
      </div>
    </>
  )
}

function Player({ events, requests, errors, frustrations, truncated, startAt }: { events: Chunk['events']; requests: Request[]; errors: PageError[]; frustrations: Frustration[]; truncated: boolean; startAt?: number }) {
  const stage = useRef<HTMLDivElement>(null)
  const player = useRef<Replayer | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState('1')
  const [time, setTime] = useState(0)
  const [tab, setTab] = useState<'requests' | 'errors' | 'frustration'>(startAt ? 'frustration' : 'requests')
  const start = events[0]!.timestamp
  const total = events.at(-1)!.timestamp - start
  const meta = useMemo(() => events.find((e) => e.type === 4)?.data, [events])
  const pages = useMemo(() => events.filter((e) => e.type === 4 && e.data?.href).map((e) => ({ at: e.timestamp - start, href: e.data!.href! })), [events, start])

  useEffect(() => {
    const root = stage.current
    if (!root) return
    const r = new Replayer(events as never, { root, skipInactive: true, mouseTail: false, showWarning: false, UNSAFE_replayCanvas: false })
    player.current = r
    // The recorded window, scaled to fit the stage.
    const fit = () => {
      const w = meta?.width ?? 1280
      const h = meta?.height ?? 800
      const scale = Math.min(root.clientWidth / w, root.clientHeight / h, 1)
      r.wrapper.style.transform = `scale(${scale})`
      r.wrapper.style.transformOrigin = 'top left'
      r.wrapper.style.position = 'absolute'
      r.wrapper.style.left = `${(root.clientWidth - w * scale) / 2}px`
      r.wrapper.style.top = `${(root.clientHeight - h * scale) / 2}px`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(root)
    r.on('finish', () => setPlaying(false))
    // Opened at a moment (from a rage click, say): a second before it, to see what led up to it.
    const first = events[0]!.timestamp
    r.pause(startAt ? Math.max(0, startAt - first - 1000) : 0)
    let frame = 0
    const tick = () => {
      setTime(r.getCurrentTime())
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      r.destroy()
      player.current = null
    }
  }, [events, meta, startAt])

  const seek = (offset: number) => {
    const r = player.current
    if (!r) return
    const t = Math.max(0, Math.min(total, offset))
    if (playing) r.play(t)
    else r.pause(t)
    setTime(t)
  }
  const toggle = () => {
    const r = player.current
    if (!r) return
    if (playing) r.pause()
    else r.play(time >= total - 100 ? 0 : time)
    setPlaying(!playing)
  }
  const page = [...pages].reverse().find((p) => p.at <= time)?.href ?? pages[0]?.href ?? ''
  const failed = requests.filter((r) => r.status === 0 || r.status >= 400)

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="grid min-w-0 gap-2">
        <div className="flex items-center gap-2 rounded-t-lg border border-b-0 bg-card px-3 py-2 text-[12px]">
          <span className="size-2 rounded-full bg-muted-foreground/30" />
          <span className="num truncate text-muted-foreground">{page}</span>
        </div>
        <div ref={stage} className="relative -mt-2 h-[min(62vh,640px)] overflow-hidden rounded-b-lg border bg-secondary/40" />
        {truncated && <p className="text-[12px] text-warn">This session is long: only its first 60 MB are played.</p>}
        <div className="grid gap-1.5 rounded-lg border bg-card px-3 py-2.5">
          {/* What happened when: errors and failed requests above the scrubber. */}
          <div className="relative h-2">
            {errors.map((e, i) => (
              <button key={`e${i}`} type="button" title={e.message} aria-label={`Error at ${mmss(e.at - start)}`} onClick={() => seek(e.at - start)} className="absolute top-0 h-2 w-1 -translate-x-1/2 rounded-full bg-error" style={{ left: `${((e.at - start) / total) * 100}%` }} />
            ))}
            {frustrations.map((f, i) => (
              <button key={`f${i}`} type="button" title={`${f.kind === 'rage' ? 'Rage clicks' : 'Dead click'}: ${f.text || f.target}`} aria-label={`${f.kind === 'rage' ? 'Rage clicks' : 'Dead click'} at ${mmss(f.at - start)}`} onClick={() => seek(f.at - start - 1000)} className={cn('absolute top-0 h-2 w-1 -translate-x-1/2 rounded-full', f.kind === 'rage' ? 'bg-primary' : 'bg-muted-foreground')} style={{ left: `${((f.at - start) / total) * 100}%` }} />
            ))}
            {failed.map((r, i) => (
              <button key={`r${i}`} type="button" title={`${r.method} ${r.url} → ${r.status || 'failed'}`} aria-label={`Failed request at ${mmss(r.at - start)}`} onClick={() => seek(r.at - start)} className="absolute top-0 h-2 w-1 -translate-x-1/2 rounded-full bg-warn" style={{ left: `${((r.at - start) / total) * 100}%` }} />
            ))}
          </div>
          <input type="range" min={0} max={total} value={Math.min(time, total)} onChange={(e) => seek(Number(e.target.value))} aria-label="Position in the recording" className="w-full accent-[var(--primary)]" />
          <div className="flex items-center gap-3">
            <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} className="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground">
              {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            </button>
            <span className="num text-[12.5px]">
              {mmss(time)} <span className="text-faint">/ {mmss(total)}</span>
            </span>
            <span className="ml-auto">
              <Segmented
                label="Speed"
                value={speed}
                onChange={(v) => {
                  setSpeed(v)
                  player.current?.setConfig({ speed: Number(v) })
                }}
                options={[{ value: '1', label: '1×' }, { value: '2', label: '2×' }, { value: '4', label: '4×' }]}
              />
            </span>
          </div>
        </div>
      </div>
      <Panel
        title={<Segmented label="Show" value={tab} onChange={setTab} options={[{ value: 'requests', label: `Requests ${requests.length}` }, { value: 'errors', label: `Errors ${errors.length}` }, { value: 'frustration', label: `Frustration ${frustrations.length}` }]} />}
        bodyClassName="max-h-[70vh] overflow-y-auto p-0"
      >
        {tab === 'requests' ? (
          requests.length ? (
            <ul className="divide-y">
              {requests.map((r, i) => {
                const past = r.at - start <= time
                return (
                  <li key={i} className={cn('grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 text-[12px]', !past && 'opacity-50')}>
                    <button type="button" className="num text-left text-faint hover:text-foreground" onClick={() => seek(r.at - start)}>{mmss(r.at - start)}</button>
                    <span className="grid min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className={cn('num', r.status === 0 || r.status >= 500 ? 'text-error' : r.status >= 400 ? 'text-warn' : 'text-ok')}>{r.status || 'failed'}</span>
                        <span className="num text-muted-foreground">{r.method}</span>
                        <span className="num truncate" title={r.url}>{pathOf(r.url)}</span>
                      </span>
                      <span className="num text-[11px] text-faint">{duration(r.duration_ms)}</span>
                    </span>
                    {r.trace_id ? (
                      <Link to="/traces/$traceId" params={{ traceId: r.trace_id }} className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] text-muted-foreground hover:text-foreground" title="The backend's trace of this request">
                        <Waypoints className="size-3" /> Trace
                      </Link>
                    ) : (
                      <span />
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <Empty title="No requests recorded" />
          )
        ) : tab === 'frustration' ? (
          frustrations.length ? (
            <ul className="divide-y">
              {frustrations.map((f, i) => (
                <li key={i} className="grid grid-cols-[44px_minmax(0,1fr)] gap-2 px-3 py-2 text-[12px]">
                  <button type="button" className="num text-left text-faint hover:text-foreground" onClick={() => seek(f.at - start - 1000)}>{mmss(f.at - start)}</button>
                  <span className="grid min-w-0 gap-0.5">
                    <span className={cn('font-medium', f.kind === 'rage' ? 'text-warn' : 'text-foreground')}>{f.kind === 'rage' ? 'Rage clicks' : 'Dead click'}{f.text && <span className="font-normal text-muted-foreground"> on “{f.text}”</span>}</span>
                    <span className="num truncate text-[11px] text-faint" title={f.target}>{f.target}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No rage or dead clicks" />
          )
        ) : errors.length ? (
          <ul className="divide-y">
            {errors.map((e, i) => (
              <li key={i} className="grid grid-cols-[44px_minmax(0,1fr)] gap-2 px-3 py-2 text-[12px]">
                <button type="button" className="num text-left text-faint hover:text-foreground" onClick={() => seek(e.at - start)}>{mmss(e.at - start)}</button>
                <span className="num break-words text-error">{e.message}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No errors on the page" />
        )}
      </Panel>
    </div>
  )
}
