import { Link, useParams, useSearch } from '@tanstack/react-router'
import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Replayer } from 'rrweb'
import 'rrweb/dist/style.css'
import { AppWindow, ArrowLeft, Bug, ChevronDown, Globe, Network, Pause, Play, RotateCcw, ScrollText, ShieldCheck, Target, Waypoints, Zap } from '@/components/icons'
import { CopyButton, Empty, ErrorBox, Loading, Segmented, Switch } from '@/components/kit'
import { Avatar, browserOf, mmss } from '@/components/replay-kit'
import { PageBar } from '@/components/shell'
import { Input } from '@/components/ui/input'
import { useApi } from '@/lib/api'
import { bytes, clock, duration } from '@/lib/format'
import { type Chunk, type Crumb, type CrumbKind, failed, marks, pathOf, readRecording, type Recording, type Request } from '@/lib/replay'
import { cn } from '@/lib/utils'

type Session = { session_id: string; user_id: string; anonymous_id: string; user_agent: string; started_at: string; ended_at: string; chunks: { payload: string }[]; truncated: boolean }

/** base64 gzipped JSON to the chunk, in the browser. */
async function unpack(payload: string): Promise<Chunk> {
  const raw = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))
  return JSON.parse(await new Response(stream).text()) as Chunk
}

export function ReplayPage() {
  const { id } = useParams({ from: '/replays/$id' })
  const { at } = useSearch({ from: '/replays/$id' })
  const { data, error } = useApi<Session>(`/v1/replays/${id}`)
  const [recording, setRecording] = useState<Recording | null>(null)
  const [unpackError, setUnpackError] = useState<Error | null>(null)

  useEffect(() => {
    if (!data) return
    let gone = false
    Promise.all(data.chunks.map((c) => unpack(c.payload)))
      .then((chunks) => !gone && setRecording(readRecording(chunks)))
      .catch((e: Error) => !gone && setUnpackError(e))
    return () => {
      gone = true
    }
  }, [data])

  const person = data?.user_id || data?.anonymous_id || ''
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
      <div className="grid gap-3 p-4">
        <ErrorBox error={error ?? unpackError} />
        {data && recording && (
          <header className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <div className="flex min-w-0 items-center gap-3">
              <Avatar name={person} known={!!data.user_id} className="size-9 text-[13px]" />
              <div className="grid min-w-0">
                <Link to="/people/$id" params={{ id: person }} className="truncate text-[15px] font-semibold hover:underline" title="Everything this person did">
                  {data.user_id || 'Anonymous visitor'}
                </Link>
                <span className="truncate text-[12px] text-muted-foreground">
                  {browserOf(data.user_agent)} · {clock(data.started_at)}
                </span>
              </div>
            </div>
            <dl className="ml-auto flex gap-6 text-right">
              <Figure label="Errors" value={recording.errors.length} tone="text-error" />
              <Figure label="Failed requests" value={recording.requests.filter(failed).length} tone="text-warn" />
              <Figure label="Rage clicks" value={recording.frustrations.filter((f) => f.kind === 'rage').length} tone="text-warn" />
              <Figure label="Dead clicks" value={recording.frustrations.filter((f) => f.kind === 'dead').length} />
            </dl>
          </header>
        )}
        {!recording || !data ? !(error ?? unpackError) && <Loading rows={10} /> : recording.events.length < 2 ? <Empty title="This recording has nothing to play yet" /> : <Player key={id} recording={recording} session={data} startAt={at ? Date.parse(at) : undefined} />}
      </div>
    </>
  )
}

function Figure({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="grid">
      <dt className="text-[11.5px] text-muted-foreground">{label}</dt>
      <dd className={cn('num text-[15px] font-medium', value ? tone : 'text-faint')}>{value}</dd>
    </div>
  )
}

// ---------- the player ----------

type Tab = 'crumbs' | 'console' | 'network' | 'errors' | 'details'
const SPEEDS = ['0.5', '1', '2', '4', '8']

function Player({ recording, session, startAt }: { recording: Recording; session: Session; startAt?: number }) {
  const { events, requests, errors, lines, pages, crumbs, idle, privacy } = recording
  const frame = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const player = useRef<Replayer | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState('1')
  const [skipIdle, setSkipIdle] = useState(true)
  const [time, setTime] = useState(0)
  const [tab, setTab] = useState<Tab>('crumbs')
  const start = events[0]!.timestamp
  const total = Math.max(1, events.at(-1)!.timestamp - start)

  useEffect(() => {
    const root = stage.current
    if (!root) return
    const r = new Replayer(events as never, {
      root,
      skipInactive: true,
      mouseTail: false,
      showWarning: false,
      // The keyboard stays with the viewer. Otherwise a field focused in the recording takes it, and space and the arrows stop working.
      triggerFocus: false,
      UNSAFE_replayCanvas: false,
      // What was left out of the recording reads as left out, not as an empty box.
      insertStyleRules: ['.oriel-block, .rr-block { background: repeating-linear-gradient(135deg, #8883 0 6px, #8881 6px 12px) !important; }'],
    })
    player.current = r
    // The recorded window, scaled to fit the stage. It changes when the person resizes theirs.
    let size = events.find((e) => e.type === 4)?.data
    const fit = () => {
      const w = size?.width || 1280
      const h = size?.height || 800
      const scale = Math.min(root.clientWidth / w, root.clientHeight / h, 1)
      Object.assign(r.wrapper.style, { transform: `scale(${scale})`, transformOrigin: 'top left', position: 'absolute', left: `${(root.clientWidth - w * scale) / 2}px`, top: `${(root.clientHeight - h * scale) / 2}px` })
    }
    r.on('resize', (d) => {
      size = d as { width: number; height: number }
      fit()
    })
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(root)
    r.on('finish', () => setPlaying(false))
    // Opened at a moment (from a rage click, say): a second before it, to see what led up to it.
    r.pause(startAt ? Math.min(total, Math.max(0, startAt - start - 1000)) : 0)
    let next = 0
    const tick = () => {
      setTime(Math.min(total, Math.max(0, r.getCurrentTime())))
      next = requestAnimationFrame(tick)
    }
    next = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(next)
      observer.disconnect()
      r.destroy()
      player.current = null
    }
  }, [events, start, total, startAt])

  const state = useRef({ playing, time })
  useLayoutEffect(() => {
    state.current = { playing, time }
  })
  /** To a moment, given as the clock time it was recorded at. */
  const seekTo = useCallback(
    (at: number) => {
      const t = Math.max(0, Math.min(total, at - start))
      if (state.current.playing) player.current?.play(t)
      else player.current?.pause(t)
      setTime(t)
    },
    [start, total],
  )
  const toggle = useCallback(() => {
    const r = player.current
    if (!r) return
    if (state.current.playing) r.pause()
    else r.play(state.current.time >= total - 100 ? 0 : state.current.time)
    setPlaying(!state.current.playing)
  }, [total])

  // Space plays and pauses, the arrows move five seconds: unless a control or a field has the keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest?.('input, textarea, select, button, a, [role=dialog]')) return
      if (e.key === ' ') toggle()
      else if (e.key === 'ArrowLeft') seekTo(start + state.current.time - 5000)
      else if (e.key === 'ArrowRight') seekTo(start + state.current.time + 5000)
      else return
      e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [toggle, seekTo, start])

  const now = start + time
  const page = pages.findLast((p) => p.at <= now)?.href ?? pages[0]?.href ?? ''
  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: 'crumbs', label: 'Breadcrumbs' },
    { value: 'console', label: 'Console', count: lines.length },
    { value: 'network', label: 'Network', count: requests.length },
    { value: 'errors', label: 'Errors', count: errors.length },
    { value: 'details', label: 'Details' },
  ]

  return (
    <div className="grid items-stretch gap-3 xl:h-[calc(100svh-13rem)] xl:min-h-[520px] xl:grid-cols-[minmax(0,1.25fr)_minmax(380px,1fr)]">
      <div ref={frame} className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border bg-card">
        <div className="flex h-9 shrink-0 items-center gap-2 border-b px-2.5 text-[12px]">
          <Globe className="size-3.5 text-faint" />
          <span className="num min-w-0 flex-1 truncate text-muted-foreground" title={page}>
            {page}
          </span>
          <CopyButton value={page} label="page address" />
          <button type="button" onClick={() => setTab('details')} className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] text-muted-foreground hover:bg-secondary hover:text-foreground" title="What was hidden from this recording">
            <ShieldCheck className={cn('size-3.5', privacy?.masking === 'off' ? 'text-warn' : 'text-ok')} />
            {MASKED_AS[privacy?.masking ?? 'fields']}
          </button>
        </div>
        <div ref={stage} inert className="relative h-[52vh] min-h-0 overflow-hidden bg-secondary/40 xl:h-auto xl:flex-1" />
        <Timeline crumbs={crumbs} idle={idle} start={start} total={total} time={time} onSeek={seekTo} />
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t px-3 py-2">
          <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} title="Space" className="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground">
            {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          </button>
          <button type="button" onClick={() => seekTo(now - 10_000)} aria-label="Back 10 seconds" title="Back 10 seconds" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <RotateCcw className="size-4" />
          </button>
          <span className="num text-[12.5px]">
            {mmss(time)} <span className="text-faint">/ {mmss(total)}</span>
          </span>
          <label className="ml-auto flex items-center gap-2 text-[12px] text-muted-foreground">
            <Switch
              on={skipIdle}
              onChange={(v) => {
                setSkipIdle(v)
                player.current?.setConfig({ skipInactive: v })
              }}
              label="Skip idle time"
            />
            Skip idle
          </label>
          <Segmented
            label="Speed"
            value={speed}
            onChange={(v) => {
              setSpeed(v)
              player.current?.setConfig({ speed: Number(v) })
            }}
            options={SPEEDS.map((s) => ({ value: s, label: `${s}×` }))}
          />
          <CopyButton value={`${location.origin}${location.pathname}?at=${encodeURIComponent(new Date(now).toISOString())}`} label="link to this moment" />
          <button type="button" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : frame.current?.requestFullscreen())} aria-label="Full screen" title="Full screen" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <AppWindow className="size-4" />
          </button>
        </div>
        {session.truncated && <p className="border-t px-3 py-1.5 text-[12px] text-warn">This session is long: only its first 60 MB are played.</p>}
      </div>

      <section className="flex max-h-[80vh] min-h-0 min-w-0 flex-col overflow-hidden rounded-md border bg-card xl:max-h-none">
        <div role="tablist" aria-label="About this session" className="scrollbar-thin flex h-9 shrink-0 items-stretch gap-1 overflow-x-auto border-b px-2">
          {tabs.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              onClick={() => setTab(t.value)}
              className={cn('relative flex items-center gap-1.5 px-2 text-[12.5px] whitespace-nowrap text-muted-foreground hover:text-foreground', tab === t.value && 'text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:bg-primary')}
            >
              {t.label}
              {t.count !== undefined && <span className="num text-[11px] text-faint">{t.count}</span>}
            </button>
          ))}
        </div>
        {tab === 'crumbs' && <Breadcrumbs crumbs={crumbs} start={start} past={crumbs.filter((c) => c.at <= now).length} onSeek={seekTo} />}
        {tab === 'console' && <ConsoleTab lines={lines} start={start} past={lines.filter((l) => l.at <= now).length} onSeek={seekTo} off={!privacy ? 'old' : privacy.console === 'off' ? 'off' : null} />}
        {tab === 'network' && <NetworkTab requests={requests} start={start} past={requests.filter((r) => r.at <= now).length} onSeek={seekTo} />}
        {tab === 'errors' && (
          <Follow past={errors.filter((e) => e.at <= now).length}>
            {errors.length ? errors.map((e, i) => <Row key={i} at={e.at} start={start} onSeek={seekTo} icon={<KindIcon kind="error" />} title={<span className="break-words text-error">{e.message}</span>} />) : <Empty title="No errors on the page">What failed on the backend is under Network: open a request&apos;s trace.</Empty>}
          </Follow>
        )}
        {tab === 'details' && <Details session={session} recording={recording} total={total} />}
      </section>
    </div>
  )
}

const TONE: Record<CrumbKind, string> = { page: 'var(--s7)', click: 'var(--muted-foreground)', rage: 'var(--warn)', dead: 'var(--faint)', error: 'var(--error)', console: 'var(--error)', request: 'var(--warn)' }
const ICON: Record<CrumbKind, typeof Globe> = { page: Globe, click: Target, rage: Zap, dead: Target, error: Bug, console: ScrollText, request: Network }

function KindIcon({ kind }: { kind: CrumbKind }) {
  const Icon = ICON[kind]
  return (
    <span className="grid size-6 place-items-center rounded-full" style={{ color: TONE[kind], backgroundColor: `color-mix(in oklab, ${TONE[kind]} 14%, transparent)` }}>
      <Icon className="size-3.5" />
    </span>
  )
}

/** What happened when, over the whole session: marks to jump to, idle stretches shaded, and the playhead. */
const Timeline = memo(function Timeline({ crumbs, idle, start, total, time, onSeek }: { crumbs: Crumb[]; idle: Recording['idle']; start: number; total: number; time: number; onSeek: (at: number) => void }) {
  const at = (t: number) => `${(t / total) * 100}%`
  const dots = useMemo(() => marks(crumbs, start, total), [crumbs, start, total])
  // Four or so round times along it.
  const step = [5, 10, 30, 60, 120, 300, 600, 1800, 3600].map((s) => s * 1000).find((s) => total / s <= 6) ?? 7_200_000
  return (
    <div className="shrink-0 border-t px-4 pt-2 pb-1">
      <div className="relative h-9 rounded-md bg-secondary/60 has-focus-visible:ring-2 has-focus-visible:ring-ring">
        {idle.map((s) => (
          <span key={s.from} title="Idle" className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,var(--border)_0_4px,transparent_4px_8px)]" style={{ left: at(s.from - start), width: at(s.to - s.from) }} />
        ))}
        <span className="absolute inset-y-0 left-0 rounded-l-md bg-primary/15" style={{ width: at(time) }} />
        <input type="range" min={0} max={total} step={100} value={time} onChange={(e) => onSeek(start + Number(e.target.value))} aria-label="Position in the recording" aria-valuetext={`${mmss(time)} of ${mmss(total)}`} className="absolute inset-0 size-full cursor-pointer opacity-0" />
        {dots.map((d) => (
          <button
            key={d.items[0]!.at}
            type="button"
            onClick={() => onSeek(d.at - (d.kind === 'rage' || d.kind === 'dead' ? 1000 : 0))}
            aria-label={`${d.items.length > 1 ? `${d.items.length} events` : d.items[0]!.title} at ${mmss(d.at - start)}`}
            title={d.items.slice(0, 5).map((c) => `${mmss(c.at - start)}  ${c.title}${c.detail ? `: ${c.detail.slice(0, 80)}` : ''}`).join('\n') + (d.items.length > 5 ? `\nand ${d.items.length - 5} more` : '')}
            className="absolute top-1/2 grid h-6 w-3 -translate-x-1/2 -translate-y-1/2 place-items-center"
            style={{ left: at(d.at - start) }}
          >
            <span className="size-2 rounded-full ring-2 ring-card" style={{ backgroundColor: TONE[d.kind] }} />
          </button>
        ))}
        <span className="pointer-events-none absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-primary" style={{ left: at(time) }} />
      </div>
      <div className="relative h-4" aria-hidden>
        {Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step)
          .filter((t) => t / total < 0.96)
          .map((t) => (
            <span key={t} className={cn('num absolute top-0.5 text-[10.5px] text-faint', t > 0 && '-translate-x-1/2')} style={{ left: at(t) }}>
              {mmss(t)}
            </span>
          ))}
      </div>
    </div>
  )
})

// ---------- the lists beside it, following the playhead ----------

/** A list that keeps the latest thing to have happened in view, without moving the page around it. */
function Follow({ past, children, className }: { past: number; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current
    const row = el?.querySelectorAll<HTMLElement>('[data-row]')[Math.max(0, past - 1)]
    if (!el || !row) return
    const top = row.offsetTop - el.offsetTop
    if (top < el.scrollTop || top + row.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = top - el.clientHeight / 2
  }, [past])
  return (
    <div ref={box} className={cn('scrollbar-thin min-h-0 flex-1 overflow-y-auto', className)}>
      {children}
    </div>
  )
}

function Row({ at, start, onSeek, icon, title, detail, action, state }: { at: number; start: number; onSeek: (at: number) => void; icon?: ReactNode; title: ReactNode; detail?: ReactNode; action?: ReactNode; state?: 'now' | 'next' }) {
  return (
    <div data-row aria-current={state === 'now' ? 'step' : undefined} className={cn('relative flex items-start border-b border-border/60 text-[12.5px] hover:bg-row-hover', state === 'now' && 'bg-accent/60 hover:bg-accent/60', state === 'next' && 'opacity-55')}>
      <button type="button" onClick={() => onSeek(at)} className="flex min-w-0 flex-1 items-start gap-2.5 px-3 py-2 text-left">
        {icon}
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="min-w-0">{title}</span>
          {detail && <span className="num text-[11.5px] break-words text-muted-foreground">{detail}</span>}
        </span>
        <span className="num shrink-0 text-[11.5px] text-faint">{mmss(at - start)}</span>
      </button>
      {action && <span className="self-center pr-3">{action}</span>}
    </div>
  )
}
const stateOf = (i: number, past: number) => (i === past - 1 ? ('now' as const) : i >= past ? ('next' as const) : undefined)

function TraceLink({ id }: { id: string }) {
  return (
    <Link to="/traces/$traceId" params={{ traceId: id }} className="inline-flex items-center gap-1 rounded-md border bg-card px-2 py-1 text-[11.5px] text-muted-foreground hover:text-foreground" title="What the backend did for this request">
      <Waypoints className="size-3" /> Trace
    </Link>
  )
}

const Breadcrumbs = memo(function Breadcrumbs({ crumbs, start, past, onSeek }: { crumbs: Crumb[]; start: number; past: number; onSeek: (at: number) => void }) {
  return (
    <Follow past={past}>
      {crumbs.map((c, i) => (
        <Row key={i} at={c.at} start={start} onSeek={onSeek} state={stateOf(i, past)} icon={<KindIcon kind={c.kind} />} title={<span className="font-medium break-words">{c.title}</span>} detail={c.detail || undefined} action={c.trace_id && <TraceLink id={c.trace_id} />} />
      ))}
    </Follow>
  )
})

const ConsoleTab = memo(function ConsoleTab({ lines, start, past, onSeek, off }: { lines: Recording['lines']; start: number; past: number; onSeek: (at: number) => void; off: 'old' | 'off' | null }) {
  const [text, setText] = useState('')
  const shown = lines.map((l, i) => ({ ...l, i })).filter((l) => l.message.toLowerCase().includes(text.toLowerCase()))
  if (!lines.length)
    return (
      <Empty icon={<ScrollText className="size-5" />} title={off ? 'Console lines were not recorded' : 'Nothing in the console'}>
        {off === 'old' ? 'This session was recorded before the script kept them. New ones have warnings and errors.' : off === 'off' ? 'The page turned them off, or uses strict masking.' : 'No warnings or errors were written. To record every line, add data-console="all" to the script tag.'}
      </Empty>
    )
  return (
    <>
      <div className="border-b p-2">
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search console lines" aria-label="Search console lines" className="h-7 text-[12.5px]" />
      </div>
      <Follow past={shown.filter((l) => l.i < past).length}>
        {shown.map((l) => (
          <Row key={l.i} at={l.at} start={start} onSeek={onSeek} state={stateOf(l.i, past)} title={<span className={cn('num text-[12px] break-words', l.level === 'error' ? 'text-error' : l.level === 'warn' ? 'text-warn' : 'text-foreground')}>{l.message}</span>} />
        ))}
      </Follow>
    </>
  )
})

const NetworkTab = memo(function NetworkTab({ requests, start, past, onSeek }: { requests: Request[]; start: number; past: number; onSeek: (at: number) => void }) {
  const [text, setText] = useState('')
  const [only, setOnly] = useState<'all' | 'failed'>('all')
  const [open, setOpen] = useState<number | null>(null)
  const shown = requests.map((r, i) => ({ ...r, i })).filter((r) => (only === 'all' || failed(r)) && r.url.toLowerCase().includes(text.toLowerCase()))
  const slowest = Math.max(1, ...requests.map((r) => r.duration_ms))
  if (!requests.length) return <Empty icon={<Network className="size-5" />} title="No requests recorded" />
  const grid = 'grid grid-cols-[48px_44px_minmax(0,1fr)_96px_44px_16px] items-center gap-2 px-3'
  return (
    <>
      <div className="flex gap-2 border-b p-2">
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search requests" aria-label="Search requests" className="h-7 flex-1 text-[12.5px]" />
        <Segmented label="Requests" value={only} onChange={setOnly} options={[{ value: 'all', label: 'All' }, { value: 'failed', label: `Failed ${requests.filter(failed).length}` }]} />
      </div>
      <div className={cn(grid, 'h-7 shrink-0 border-b text-[11.5px] text-muted-foreground')} aria-hidden>
        <span>Method</span>
        <span>Status</span>
        <span>Path</span>
        <span>Duration</span>
        <span className="text-right">Time</span>
      </div>
      <Follow past={shown.filter((r) => r.i < past).length}>
        {shown.length === 0 && <Empty title="No request matches" />}
        {shown.map((r) => {
          const state = stateOf(r.i, past)
          const tone = r.status === 0 || r.status >= 500 ? 'text-error' : r.status >= 400 ? 'text-warn' : 'text-ok'
          return (
            <div key={r.i} data-row className={cn('border-b border-border/60 text-[12px]', state === 'now' && 'bg-accent/60', state === 'next' && open !== r.i && 'opacity-55')}>
              <button type="button" aria-expanded={open === r.i} onClick={() => setOpen(open === r.i ? null : r.i)} className={cn(grid, 'num h-8 w-full text-left hover:bg-row-hover')}>
                <span className="text-muted-foreground">{r.method}</span>
                <span className={tone}>{r.status || 'fail'}</span>
                <span className="truncate" title={r.url}>
                  {pathOf(r.url)}
                </span>
                <span className="grid gap-1">
                  <span className="text-[11px] leading-none text-muted-foreground">{duration(r.duration_ms)}</span>
                  <span className="h-[3px] rounded-full bg-secondary">
                    <span className={cn('block h-full min-w-[2px] rounded-full', failed(r) ? 'bg-error' : 'bg-primary/70')} style={{ width: `${(r.duration_ms / slowest) * 100}%` }} />
                  </span>
                </span>
                <span className="text-right text-faint">{mmss(r.at - start)}</span>
                <ChevronDown className={cn('size-3 text-faint transition-transform', open === r.i && 'rotate-180')} />
              </button>
              {open === r.i && (
                <div className="grid gap-2.5 bg-panel px-3 py-2.5">
                  <span className="num text-[11.5px] break-all text-muted-foreground">{r.url}</span>
                  <span className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => onSeek(r.at)} className="inline-flex items-center gap-1 rounded-md border bg-card px-2 py-1 text-[11.5px] text-muted-foreground hover:text-foreground">
                      <Play className="size-3" /> Go to {mmss(r.at - start)}
                    </button>
                    {r.trace_id ? <TraceLink id={r.trace_id} /> : <span className="text-[11.5px] text-faint">No trace: this went to an origin not listed in data-propagate.</span>}
                  </span>
                </div>
              )}
            </div>
          )
        })}
      </Follow>
    </>
  )
})

const MASKED_AS = { strict: 'Strict masking', text: 'All text masked', fields: 'Form fields masked', off: 'Masking off' }

function Details({ session, recording, total }: { session: Session; recording: Recording; total: number }) {
  const { privacy, pages, requests } = recording
  const size = recording.events.find((e) => e.type === 4)?.data
  const weight = session.chunks.reduce((n, c) => n + c.payload.length * 0.75, 0)
  const facts: [string, ReactNode][] = [
    ['User', session.user_id || 'Not signed in'],
    ['Device id', session.anonymous_id],
    ['Browser', browserOf(session.user_agent)],
    ['Window', size?.width ? `${size.width} × ${size.height}` : '–'],
    ['Started', clock(session.started_at)],
    ['Length', mmss(total)],
    ['Pages', pages.length],
    ['Requests', requests.length],
    ['Recording', `${bytes(weight)} compressed`],
    ['Session', session.session_id],
  ]
  const masking = privacy?.masking ?? 'fields'
  const strict = masking === 'strict'
  const allText = strict || masking === 'text'
  const hidden: [string, boolean, ReactNode][] = [
    ['Form fields', masking !== 'off', masking === 'off' ? 'Recorded as typed, except passwords, card numbers and the like, which never are.' : 'Everything typed or chosen is masked.'],
    ['Page text', allText, allText ? 'All of it is masked.' : <>Recorded as shown{privacy?.mask && <>, except in <Code>{privacy.mask}</Code></>}. For one part, use <Code>class=&quot;oriel-mask&quot;</Code>.</>],
    ['Images, media', strict, strict ? 'Left out, and shown here as striped boxes.' : 'Shown from their address, as on the page.'],
    ['Addresses', strict, strict ? 'Kept without query strings, and with ids replaced by :id.' : 'Page and request addresses are recorded in full, with their query strings.'],
    ['Error messages', strict, strict ? 'Only the kind of error is kept.' : 'Recorded in full.'],
    ['Chosen elements', true, <>Anything in <Code>class=&quot;oriel-block&quot;</Code>{privacy?.block && <> or <Code>{privacy.block}</Code></>} is left out, and shown here as a striped box.</>],
  ]
  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
      <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-b px-3 py-3 text-[12.5px]">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="num break-all">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-3 px-3 py-3">
        <div className="grid gap-1">
          <h3 className="flex items-center gap-1.5 text-[13px] font-medium">
            <ShieldCheck className="size-4 text-ok" /> What this recording hides
          </h3>
          <p className="text-[12px] text-muted-foreground">Masking happens in the visitor&apos;s browser, before anything is sent: what is hidden never reached Opklar and cannot be shown. Set it with <Code>data-masking</Code> on the script tag (<Code>strict</Code>, <Code>fields</Code> or <Code>off</Code>). Changes apply to new recordings.</p>
        </div>
        <ul className="grid gap-2.5">
          {hidden.map(([what, on, how]) => (
            <li key={what} className="grid grid-cols-[110px_minmax(0,1fr)] gap-3 text-[12.5px]">
              <span className="grid content-start">
                {what}
                <span className={cn('text-[11.5px]', on ? 'text-ok' : 'text-warn')}>{on ? 'Hidden' : 'Visible'}</span>
              </span>
              <span className="text-muted-foreground">{how}</span>
            </li>
          ))}
        </ul>
        {!privacy && <p className="text-[12px] text-faint">Recorded before the script noted its privacy settings, so masked text or blocks set by the page are not listed.</p>}
      </div>
    </div>
  )
}
const Code = ({ children }: { children: ReactNode }) => <code className="num rounded bg-secondary px-1 py-0.5 text-[11.5px] break-all">{children}</code>
