import { Link, useParams, useSearch } from '@tanstack/react-router'
import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Replayer } from 'rrweb'
import 'rrweb/dist/style.css'
import './replay.css'
import { SearchField } from '@/components/filters'
import { AppWindow, Bug, ChevronDown, CursorClick, Globe, type Icon, MonitorPlay, Network, Pause, Play, RotateCcw, ScrollText, ShieldCheck, Target, UserRound, Zap } from '@/components/icons'
import { CopyButton, Empty, ErrorBox, Loading, Segmented, State } from '@/components/kit'
import { broke, browserOf, mmss, wrongsOf } from '@/components/replay-kit'
import { PageBar } from '@/components/shell'
import { Facts, SheetPart } from '@/components/side-sheet'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ApiError, useApi } from '@/lib/api'
import { bytes, clock, duration, many, moment } from '@/lib/format'
import { type Chunk, type Crumb, type CrumbKind, failed, marks, pathOf, readRecording, type Recording, type Request } from '@/lib/replay'
import { cn } from '@/lib/utils'
import { movement, wake, windowOf } from './replay-math'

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
  // While another recording loads, the last one's answer is still here.
  const session = data?.session_id === id ? data : undefined
  const [read, setRead] = useState<{ id: string; recording?: Recording; error?: Error }>()

  useEffect(() => {
    if (!session) return
    let gone = false
    Promise.all(session.chunks.map((c) => unpack(c.payload)))
      .then(readRecording)
      .then((recording) => ({ recording }), (error: Error) => ({ error }))
      .then((result) => !gone && setRead({ id, ...result }))
    return () => {
      gone = true
    }
  }, [session, id])

  const recording = read?.id === id ? read.recording : undefined
  const failure = error ?? (read?.id === id ? read.error : undefined)
  const person = session?.user_id || session?.anonymous_id
  const first = recording?.pages[0]
  const rage = recording?.frustrations.filter((f) => f.kind === 'rage').length ?? 0
  const wrongs = recording ? wrongsOf({ rage, errors: recording.errors.length, failed: recording.requests.filter(failed), dead: recording.frustrations.length - rage }) : []
  const playable = !!recording && recording.events.length > 1
  return (
    <>
      <PageBar
        title={session && recording ? (
          // A long id gives way to the page and the time. On a phone they stand under it.
          <span className="flex gap-x-[0.25em] max-sm:flex-col max-sm:text-lg max-sm:leading-snug">
            <span className="truncate" title={session.user_id || undefined}>{session.user_id || 'Someone'}{!first && ','}</span>{' '}
            <span className="flex shrink-0 gap-[0.25em]">
              {first && <span className="max-w-[28ch] truncate">on {pathOf(first.href).split('?')[0]},</span>} <span>{moment(session.started_at)}</span>
            </span>
          </span>
        ) : 'Replay'}
        state={playable && <State tone={wrongs[0]?.tone ?? 'green'}>{wrongs.map((w) => many(w.n, w.what)).join(', ') || 'Nothing went wrong'}</State>}
      >
        {session && person && (
          <Button asChild variant="outline" size="sm">
            {/* In a range that holds this visit: recordings are kept longer than that page looks back at first. */}
            <Link to="/people/$id" params={{ id: person }} search={{ range: Date.now() - Date.parse(session.started_at) < 7 * 86_400_000 ? '7d' : '30d' }}><UserRound /> Everything they did</Link>
          </Button>
        )}
      </PageBar>
      {failure instanceof ApiError && (failure.status === 404 || failure.status === 400) ? (
        <Empty icon={<MonitorPlay />} title="There is no such recording">Recordings are kept for 30 days.</Empty>
      ) : failure ? (
        <div className="page"><ErrorBox error={failure} /></div>
      ) : !session || !recording ? (
        <Waiting />
      ) : !playable ? (
        <Empty icon={<MonitorPlay />} title="This recording has nothing to play yet">A page sends what happens on it every few seconds.</Empty>
      ) : (
        <Player key={`${id} ${at}`} recording={recording} session={session} startAt={at ? Date.parse(at) : undefined} />
      )}
    </>
  )
}

// ---------- the player ----------

/*
  The picture is as large as the window allows, in the shape of the window that was recorded (--shape), so nothing is left
  empty around it. The inspector takes the rest beside it, and the bar lies under both. --rest is the height all else needs.
*/
const FRAME = '@container pr-(--page-x) pb-4 pl-(--page-x) lg:pr-2 [&:fullscreen]:overflow-y-auto [&:fullscreen]:bg-background [&:fullscreen]:px-6 [&:fullscreen]:pt-3'
const GRID = 'grid grid-cols-[minmax(0,1fr)] gap-x-3 [--high:max(16rem,var(--screen,100svh)_-_var(--rest))] [--rest:26rem] @4xl:[--rest:12.5rem] [:fullscreen_&]:grid-cols-[minmax(0,1fr)] [:fullscreen_&]:[--rest:9rem]'
const WIDE = '@4xl:grid-cols-[minmax(0,calc(var(--high)*var(--shape)))_minmax(22rem,1fr)]'
/** A phone's recording stands in the middle of a grey ground, which needs some of the height. */
const UPRIGHT = '@4xl:grid-cols-[minmax(0,2fr)_minmax(22rem,3fr)] @4xl:[--rest:15.5rem] [:fullscreen_&]:[--rest:12rem]'
const PICTURE = 'mx-auto w-[min(100%,calc(var(--high)*var(--shape)))]'
const BAR = 'flex flex-wrap items-center gap-x-3 gap-y-2 py-3.5 @4xl:col-span-full @4xl:row-start-3'
const SHEET = 'flex h-[max(20rem,var(--screen,100svh)*0.6)] min-w-0 flex-col rounded-xl bg-side p-2 shadow-hairline @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1 @4xl:h-auto @4xl:contain-size [:fullscreen_&]:hidden'

/** The player's shape while the recording is on its way. */
function Waiting() {
  return (
    <div className={FRAME} style={{ '--shape': 1.6 } as React.CSSProperties} aria-busy aria-label="Loading">
      <div className={cn(GRID, WIDE)}>
        <div className="h-10" />
        <div className={cn(PICTURE, 'placeholder aspect-(--shape) rounded-xl @4xl:row-start-2')} />
        <div className={BAR}><div className="placeholder size-10 rounded-full" /><div className="placeholder h-2 flex-1 rounded-full" /></div>
        <div className={cn(SHEET, 'px-5')}><Loading rows={8} /></div>
      </div>
    </div>
  )
}

const SPEEDS = ['0.5', '1', '2', '4', '8']
/** A step lights up just before it happens, and a press on it goes there, so that one sees it happen. */
const LEAD = 300
type Tab = 'steps' | 'console' | 'network' | 'errors' | 'details'

function Player({ recording, session, startAt }: { recording: Recording; session: Session; startAt?: number }) {
  const { events, requests, errors, lines, pages, crumbs, idle, privacy } = recording
  const frame = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLDivElement>(null)
  const player = useRef<Replayer | null>(null)
  const start = events[0]!.timestamp
  const end = events.at(-1)!.timestamp
  const total = Math.max(1, end - start)
  const shape = useMemo(() => {
    const { width, height } = windowOf(events)
    return width / height
  }, [events])
  const upright = shape < 1
  // Opened at a moment (from a rage click, say): a second before it, to see what led up to it.
  const [time, setTime] = useState(startAt ? Math.min(total, Math.max(0, startAt - start - 1000)) : 0)
  const [playing, setPlaying] = useState(false)
  const [skipping, setSkipping] = useState(false)
  const [speed, setSpeed] = useState('1')
  const [skipIdle, setSkipIdle] = useState(true)
  const [tab, setTab] = useState<Tab>('steps')
  const state = useRef({ playing, time, speed, skipIdle })
  useLayoutEffect(() => {
    state.current = { playing, time, speed, skipIdle }
  })
  // From here on nothing is done and nothing goes wrong. The player skips a pause only up to the next thing done, so this one is skipped here.
  const rest = idle.at(-1)
  const over = rest?.to === end ? Math.max(rest.from, crumbs.at(-1)?.at ?? 0) - start + 2000 : Infinity

  useEffect(() => {
    const root = picture.current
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
      insertStyleRules: ['.opklar-block, .oriel-block, .rr-block { background: repeating-linear-gradient(135deg, #8883 0 6px, #8881 6px 12px) !important; }'],
    })
    player.current = r
    // The window as it is at this moment: people resize theirs, and the bar of a phone's browser comes and goes.
    let size = events.find((e) => e.type === 4)?.data
    const fit = () => {
      const w = size?.width || 1280
      const h = size?.height || 800
      // A pixel more than fits, so that no line of the ground shows at its edges.
      const scale = Math.min((root.clientWidth + 1) / w, (root.clientHeight + 1) / h)
      root.style.setProperty('--fit', String(scale))
      r.wrapper.style.left = `${(root.clientWidth - w * scale) / 2}px`
    }
    r.on('resize', (d) => {
      size = d as { width: number; height: number }
      fit()
    })
    const observer = new ResizeObserver(fit)
    observer.observe(root)
    r.on('finish', () => setPlaying(false))
    r.on('skip-start', () => setSkipping(true))
    r.on('skip-end', () => setSkipping(false))
    r.setConfig({ speed: Number(state.current.speed), skipInactive: state.current.skipIdle })
    r.pause(state.current.time)
    let next = 0
    const tick = () => {
      const t = Math.min(total, Math.max(0, r.getCurrentTime()))
      const { playing, time, skipIdle } = state.current
      if (playing && skipIdle && time < over && t >= over && t < total - 1000) r.play(total - 1000)
      setTime(t)
      next = requestAnimationFrame(tick)
    }
    next = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(next)
      observer.disconnect()
      r.destroy()
      player.current = null
    }
  }, [events, total, over])

  /** To a moment, given as the clock time it was recorded at. */
  const seekTo = useCallback(
    (at: number) => {
      const r = player.current
      if (!r) return
      const t = Math.max(0, Math.min(total, at - start))
      // A pause it is skipping ends here: the player would go on at that speed.
      r.setConfig({ skipInactive: false })
      r.setConfig({ skipInactive: state.current.skipIdle })
      if (state.current.playing) r.play(t)
      else r.pause(t)
      setTime(t)
    },
    [start, total],
  )
  const toggle = useCallback(() => {
    const r = player.current
    if (!r) return
    const { playing, time, skipIdle } = state.current
    if (playing) r.pause()
    // The player skips the pauses it runs into, but not one it begins in.
    else r.play(time >= total - 100 ? 0 : skipIdle ? wake(recording, start + time) - start : time)
    setPlaying(!playing)
  }, [recording, start, total])

  // Space plays and pauses, the arrows move five seconds: unless a control or a field has the keyboard. The strip is the player's own.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const on = (e.target as Element).closest?.('input, textarea, select, button, a, [role=dialog], [role=menu]')
      if (e.metaKey || e.ctrlKey || e.altKey || (on && !on.matches('[type=range]'))) return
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
  const past = (items: { at: number }[]) => items.filter((x) => x.at <= now + LEAD).length
  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: 'steps', label: 'Steps' },
    { value: 'console', label: 'Console', count: lines.length },
    { value: 'network', label: 'Network', count: requests.length },
    { value: 'errors', label: 'Errors', count: errors.length },
    { value: 'details', label: 'Details' },
  ]
  return (
    <div
      ref={frame}
      className={FRAME}
      style={{ '--shape': shape } as React.CSSProperties}
      // A press with the mouse leaves the keyboard with the player, so that space and the arrows go on working.
      onMouseDown={(e) => {
        if (!(e.target as Element).closest('button')) return
        e.preventDefault()
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      }}
    >
      <div className={cn(GRID, upright ? UPRIGHT : WIDE)}>
        <div className={cn('flex h-10 items-center gap-1 text-sm text-muted-foreground', !upright && PICTURE)}>
          <span className="min-w-0 truncate" title={page}>{page}</span>
          <CopyButton value={page} label="page address" />
          <Button variant="ghost" size="xs" className="-mr-2.5 ml-auto text-sm font-normal text-muted-foreground" onClick={() => setTab('details')} title="What was hidden from this recording">
            <ShieldCheck className={cn(privacy?.masking === 'off' && 'text-warn')} /> {MASKED_AS[privacy?.masking ?? 'fields']}
          </Button>
        </div>
        <div className={cn('relative @4xl:row-start-2', upright && 'rounded-xl bg-panel p-6')}>
          <div
            ref={picture}
            inert
            className={cn(PICTURE, 'replay-picture relative aspect-(--shape) overflow-hidden bg-white', upright ? 'rounded-[1.375rem] ring-6 ring-black' : 'rounded-xl after:pointer-events-none after:absolute after:inset-0 after:z-2 after:rounded-[inherit] after:shadow-hairline')}
          />
          {skipping && playing && <span className="absolute bottom-4 left-1/2 z-2 -translate-x-1/2 rounded-full bg-black/80 px-3 py-1 text-sm font-medium text-white">Skipping idle time</span>}
        </div>
        <div className={BAR}>
          <Button size="icon" className="size-10" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} title="Space">{playing ? <Pause /> : <Play />}</Button>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={() => seekTo(now - 10_000)} aria-label="Back 10 seconds" title="Back 10 seconds"><RotateCcw /></Button>
          <span className="num mr-2 text-muted-foreground"><span className="font-medium text-foreground">{mmss(time)}</span> / {mmss(total)}</span>
          <Strip events={events} crumbs={crumbs} start={start} total={total} time={time} onSeek={seekTo} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="ml-auto gap-1 pr-2.5 pl-3" aria-label={`Speed: ${speed}×`} title="Speed and idle time"><span className="num">{speed}×</span><ChevronDown className="size-3" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {SPEEDS.map((s) => (
                <DropdownMenuCheckboxItem key={s} checked={speed === s} onCheckedChange={() => { setSpeed(s); player.current?.setConfig({ speed: Number(s) }) }}>{s}×</DropdownMenuCheckboxItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem checked={skipIdle} onCheckedChange={(on) => { setSkipIdle(on); player.current?.setConfig({ skipInactive: on }) }}>Skip idle time</DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <span title="Copy a link to this moment"><CopyButton value={`${location.origin}${location.pathname}?at=${encodeURIComponent(new Date(now).toISOString())}`} label="link to this moment" /></span>
          {document.fullscreenEnabled && (
            <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : frame.current?.requestFullscreen())} aria-label="Full screen" title="Full screen"><AppWindow /></Button>
          )}
        </div>
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className={SHEET} asChild>
          <section aria-label="What happened in this visit">
            <TabsList className="w-full bg-foreground/7" aria-label="What to list">
              {tabs.map((t) => (
                <TabsTrigger key={t.value} value={t.value} className="flex-auto gap-1 px-1">
                  {t.label}{!!t.count && <span className={cn('num text-xs font-normal', t.value === 'errors' ? 'text-error' : 'text-muted-foreground')}>{t.count}</span>}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value={tab} className="flex min-h-0 flex-1 flex-col pt-2">
              {tab === 'steps' && <Steps crumbs={crumbs} start={start} past={past(crumbs)} onSeek={seekTo} />}
              {tab === 'console' && <Console lines={lines} start={start} past={past(lines)} onSeek={seekTo} off={!privacy ? 'old' : privacy.console === 'off' ? 'off' : null} />}
              {tab === 'network' && <Requests requests={requests} start={start} past={past(requests)} onSeek={seekTo} />}
              {tab === 'errors' && <Errors errors={errors} start={start} past={past(errors)} onSeek={seekTo} />}
              {tab === 'details' && <Details session={session} recording={recording} total={total} />}
            </TabsContent>
          </section>
        </Tabs>
      </div>
      {session.truncated && <p className="pb-3 text-sm text-muted-foreground">This visit is long: only its first 60 MB are played.</p>}
    </div>
  )
}

/** What went wrong is red, what is worth a look amber; the rest is ink. */
type Bad = 'error' | 'warn' | undefined
const INK = { error: 'text-error', warn: 'text-warn' }
const badOf = (status: number): Bad => (broke(status) ? 'error' : status >= 400 ? 'warn' : undefined)

/** A step in words: what it was, where when that needs saying, and how bad. */
function said({ kind, title, detail }: Crumb): { words: string; where?: string; bad?: Bad } {
  if (kind === 'page') return { words: `${title} ${detail}` }
  if (kind === 'request') {
    // "POST 502" of "/api/pay", or "POST failed".
    const [method, status] = title.split(' ')
    // A long address is cut before how it ended.
    return { words: `${method} ${detail.length > 72 ? `${detail.slice(0, 70)}…` : detail}, ${status}`, bad: badOf(Number(status) || 0) }
  }
  if (kind === 'error' || kind === 'console') return { words: detail || title, bad: 'error' }
  if (kind === 'click') return title === 'Clicked' && detail ? { words: 'Clicked', where: detail } : { words: title }
  return { words: title, where: detail, bad: kind === 'rage' ? 'error' : 'warn' }
}

/** The visit as a strip: a bar for every moment, as high as much was done in it, and marks for what went wrong and for pages opened. */
const Strip = memo(function Strip({ events, crumbs, start, total, time, onSeek }: { events: Recording['events']; crumbs: Crumb[]; start: number; total: number; time: number; onSeek: (at: number) => void }) {
  const track = useRef<HTMLDivElement>(null)
  const [count, setCount] = useState(120)
  useLayoutEffect(() => {
    const size = new ResizeObserver(([e]) => setCount(Math.max(20, Math.round(e!.contentRect.width / 7))))
    size.observe(track.current!)
    return () => size.disconnect()
  }, [])
  const bars = useMemo(() => movement(events, count).map((much, i) => `M${i + 0.5} ${14.5 - 13 * much}v${1 + 26 * much}`).join(''), [events, count])
  const dots = useMemo(() => marks(crumbs.filter((c) => c.kind !== 'click'), start, total), [crumbs, start, total])
  const at = (t: number) => `${(t / total) * 100}%`
  return (
    <div ref={track} className="relative h-10 min-w-0 flex-1 rounded-sm outline-offset-4 outline-ring select-none has-focus-visible:outline-2 @max-4xl:-order-1 @max-4xl:basis-full">
      {['stroke-bar', 'stroke-foreground'].map((ink, passed) => (
        <svg key={ink} viewBox={`0 0 ${count} 30`} preserveAspectRatio="none" aria-hidden strokeLinecap="round" className={cn('absolute inset-x-0 bottom-0 h-[30px] w-full overflow-visible fill-none stroke-3', ink)} style={passed ? { clipPath: `inset(-2px ${100 - (time / total) * 100}% -2px -2px)` } : undefined}>
          <path d={bars} vectorEffect="non-scaling-stroke" />
        </svg>
      ))}
      <input
        type="range" min={0} max={total} step={100} value={time} onChange={(e) => onSeek(start + Number(e.target.value))}
        aria-label="Position in the recording" aria-valuetext={`${mmss(time)} of ${mmss(total)}`}
        // Pressed, it gives the keyboard back to the player, which does the same with it.
        onPointerUp={(e) => e.currentTarget.blur()}
        // Its thumb is a hair wide: a press goes to where the pointer is.
        className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0 [&::-moz-range-thumb]:w-px [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:w-px [&::-webkit-slider-thumb]:appearance-none"
      />
      {dots.map((d) => {
        const bad = d.items.map((c) => said(c).bad)
        return (
          <button
            key={d.items[0]!.at}
            type="button"
            // The keyboard has the list of steps for this.
            tabIndex={-1}
            onClick={() => onSeek(d.at - LEAD)}
            aria-label={`${d.items.length > 1 ? `${d.items.length} events` : said(d.items[0]!).words} at ${mmss(d.at - start)}`}
            title={d.items.slice(0, 5).map((c) => `${mmss(c.at - start)}  ${said(c).words.slice(0, 100)}`).join('\n') + (d.items.length > 5 ? `\nand ${d.items.length - 5} more` : '')}
            className="absolute -top-1 grid size-3.5 -translate-x-1/2 place-items-center"
            style={{ left: at(d.at - start) }}
          >
            <span className={cn('size-1.5 rounded-full', bad.includes('error') ? 'bg-red' : bad.includes('warn') ? 'bg-amber' : 'bg-spark')} />
          </button>
        )
      })}
      <span className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-foreground" style={{ left: at(time) }} />
    </div>
  )
})

// ---------- the inspector, following the player ----------

/** A list that keeps the latest thing to have happened in view, without moving the page around it. */
function Follow({ past, children }: { past: number; children: ReactNode }) {
  const box = useRef<HTMLOListElement>(null)
  useEffect(() => {
    const el = box.current
    const row = el?.querySelectorAll<HTMLElement>('[data-row]')[Math.max(0, past - 1)]
    if (el && row && (row.offsetTop < el.scrollTop || row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight)) el.scrollTop = row.offsetTop - el.clientHeight / 2
  }, [past])
  return <ol ref={box} className="scrollbar-thin relative -m-2 mt-0 min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2 pt-0.5">{children}</ol>
}

type Place = 'now' | 'next' | undefined
const placeOf = (i: number, past: number): Place => (i === past - 1 ? 'now' : i >= past ? 'next' : undefined)

/** One line of a list. The one the player is at lies on white; what is still to come is quieter. */
const ROW = (place: Place) => cn('rounded-lg', place === 'now' ? 'bg-raised shadow-chosen' : 'hover:bg-foreground/4')
const PRESS = 'flex min-w-0 flex-1 items-start gap-2.5 rounded-lg px-3 py-2.5 text-left -outline-offset-2'
const inkOf = (place: Place, bad: Bad) => (bad ? INK[bad] : place === 'next' ? 'text-muted-foreground' : '')
const At = ({ ms }: { ms: number }) => <span className="num min-w-7 text-sm leading-5 text-muted-foreground">{mmss(ms)}</span>

function Row({ at, start, place, bad, icon: Glyph, action, onSeek, children }: { at: number; start: number; place: Place; bad?: Bad; icon?: Icon; action?: ReactNode; onSeek: (at: number) => void; children: ReactNode }) {
  return (
    <li data-row aria-current={place === 'now' ? 'step' : undefined} className={cn('flex items-start', ROW(place))}>
      <button type="button" onClick={() => onSeek(at - LEAD)} className={PRESS}>
        <At ms={at - start} />
        {Glyph && <Glyph className={cn('mt-0.5', place === 'next' && 'text-muted-foreground')} />}
        <span className={cn('min-w-0 flex-1 [overflow-wrap:anywhere]', inkOf(place, bad))}>{children}</span>
      </button>
      {action}
    </li>
  )
}

const TraceLink = ({ id }: { id: string }) => (
  <Button asChild variant="outline" size="xs"><Link to="/traces/$traceId" params={{ traceId: id }} title="What the backend did for this request">Trace</Link></Button>
)

const ICON: Record<CrumbKind, Icon> = { page: Globe, click: CursorClick, rage: Zap, dead: Target, error: Bug, console: ScrollText, request: Network }

const Steps = memo(function Steps({ crumbs, start, past, onSeek }: { crumbs: Crumb[]; start: number; past: number; onSeek: (at: number) => void }) {
  return (
    <Follow past={past}>
      {crumbs.map((c, i) => {
        const { words, where, bad } = said(c)
        return (
          <Row key={i} at={c.at} start={start} onSeek={onSeek} place={placeOf(i, past)} bad={bad} icon={ICON[c.kind]} action={c.trace_id && <span className="mt-[7px] mr-2"><TraceLink id={c.trace_id} /></span>}>
            <span className="line-clamp-4" title={where ? undefined : c.detail}>{words}</span>
            {where && <code className="block font-mono text-xs leading-5 text-muted-foreground">{where}</code>}
          </Row>
        )
      })}
    </Follow>
  )
})

const Console = memo(function Console({ lines, start, past, onSeek, off }: { lines: Recording['lines']; start: number; past: number; onSeek: (at: number) => void; off: 'old' | 'off' | null }) {
  const [text, setText] = useState('')
  const shown = lines.map((l, i) => ({ ...l, i })).filter((l) => l.message.toLowerCase().includes(text.toLowerCase()))
  if (!lines.length)
    return (
      <Nothing title={off ? 'Console lines were not recorded' : 'Nothing in the console'}>
        {off === 'old' ? 'This visit was recorded before the script kept them. New ones have warnings and errors.' : off === 'off' ? 'The page turned them off, or uses strict masking.' : 'No warnings or errors were written. To record every line, add data-console="all" to the script tag.'}
      </Nothing>
    )
  return (
    <>
      <SearchField value={text} onChange={setText} placeholder="Find a line" className="mb-1.5 w-full" />
      <Follow past={shown.filter((l) => l.i < past).length}>
        {shown.length === 0 && <Nothing title="No line has that in it" />}
        {shown.map((l) => (
          <Row key={l.i} at={l.at} start={start} onSeek={onSeek} place={placeOf(l.i, past)} bad={l.level === 'error' ? 'error' : l.level === 'warn' ? 'warn' : undefined}>
            <code className="font-mono text-xs leading-5" title={l.level}>{l.message}</code>
          </Row>
        ))}
      </Follow>
    </>
  )
})

const Requests = memo(function Requests({ requests, start, past, onSeek }: { requests: Request[]; start: number; past: number; onSeek: (at: number) => void }) {
  const [text, setText] = useState('')
  const [only, setOnly] = useState<'all' | 'failed'>('all')
  const [open, setOpen] = useState<number | null>(null)
  const shown = requests.map((r, i) => ({ ...r, i })).filter((r) => (only === 'all' || failed(r)) && r.url.toLowerCase().includes(text.toLowerCase()))
  const slowest = Math.max(1, ...requests.map((r) => r.duration_ms))
  if (!requests.length) return <Nothing title="No requests were recorded" />
  return (
    <>
      <div className="flex items-center gap-2 pb-1.5">
        <SearchField value={text} onChange={setText} placeholder="Find a request" className="min-w-0 flex-1" />
        <Segmented label="Which requests" value={only} onChange={setOnly} options={[{ value: 'all', label: 'All' }, { value: 'failed', label: <>Failed <span className="num">{requests.filter(failed).length}</span></> }]} />
      </div>
      <Follow past={shown.filter((r) => r.i < past).length}>
        {shown.length === 0 && <Nothing title="No request matches" />}
        {shown.map((r) => {
          const place = placeOf(r.i, past)
          const bad = badOf(r.status)
          return (
            <li key={r.i} data-row aria-current={place === 'now' ? 'step' : undefined} className={ROW(place)}>
              <button type="button" aria-expanded={open === r.i} onClick={() => { setOpen(open === r.i ? null : r.i); if (open !== r.i) onSeek(r.at - LEAD) }} className={cn(PRESS, 'w-full')}>
                <At ms={r.at - start} />
                <span className={cn('grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_3.75rem] gap-x-3 gap-y-1.5', place === 'next' && 'text-muted-foreground')}>
                  <span className="truncate" title={r.url}>{r.method} {pathOf(r.url)}</span>
                  <span className={cn('num text-sm leading-5', bad ? INK[bad] : 'text-muted-foreground')}>{r.status || 'failed'}</span>
                  <span className="num text-right text-sm leading-5 text-muted-foreground">{duration(r.duration_ms)}</span>
                  <span className={cn('col-span-full h-1 min-w-1 rounded-full', bad === 'error' ? 'bg-red' : bad ? 'bg-amber' : 'bg-bar')} style={{ width: `${(r.duration_ms / slowest) * 100}%` }} />
                </span>
              </button>
              {open === r.i && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3 pl-12.5">
                  <code className="min-w-0 basis-full font-mono text-xs leading-5 break-all text-muted-foreground">{r.url}</code>
                  {r.trace_id ? <TraceLink id={r.trace_id} /> : <span className="text-sm text-muted-foreground">No trace: this went to an origin that data-propagate does not list.</span>}
                </div>
              )}
            </li>
          )
        })}
      </Follow>
    </>
  )
})

const Errors = memo(function Errors({ errors, start, past, onSeek }: { errors: Recording['errors']; start: number; past: number; onSeek: (at: number) => void }) {
  if (!errors.length) return <Nothing title="No errors on the page">What failed on the backend is under Network: open the trace of a request.</Nothing>
  return <Follow past={past}>{errors.map((e, i) => <Row key={i} at={e.at} start={start} onSeek={onSeek} place={placeOf(i, past)} bad="error" icon={Bug}>{e.message}</Row>)}</Follow>
})

const Nothing = ({ title, children }: { title: string; children?: ReactNode }) => <div className="p-3"><Empty slim title={title}>{children}</Empty></div>

const MASKED_AS = { strict: 'Strict masking', text: 'All text masked', fields: 'Form fields masked', off: 'Masking off' }

function Details({ session, recording, total }: { session: Session; recording: Recording; total: number }) {
  const { privacy, pages, requests } = recording
  const size = recording.events.find((e) => e.type === 4)?.data
  const weight = session.chunks.reduce((n, c) => n + c.payload.length * 0.75, 0)
  const masking = privacy?.masking ?? 'fields'
  const strict = masking === 'strict'
  const allText = strict || masking === 'text'
  const hidden: [string, boolean, ReactNode][] = [
    ['Form fields', masking !== 'off', masking === 'off' ? 'Recorded as typed, except passwords, card numbers and the like, which never are.' : 'Everything typed or chosen is masked.'],
    ['Page text', allText, allText ? 'All of it is masked.' : <>Recorded as shown{privacy?.mask && <>, except in <Code>{privacy.mask}</Code></>}. For one part, use <Code>class=&quot;opklar-mask&quot;</Code>.</>],
    ['Images, media', strict, strict ? 'Left out, and shown here as striped boxes.' : 'Shown from their address, as on the page.'],
    ['Addresses', strict, strict ? 'Kept without query strings, and with ids replaced by :id.' : 'Page and request addresses are recorded in full, with their query strings.'],
    ['Error messages', strict, strict ? 'Only the kind of error is kept.' : 'Recorded in full.'],
    ['Chosen elements', true, <>Anything in <Code>class=&quot;opklar-block&quot;</Code>{privacy?.block && <> or <Code>{privacy.block}</Code></>} is left out, and shown here as a striped box.</>],
  ]
  return (
    <div className="scrollbar-thin -m-2 mt-0 grid min-h-0 flex-1 content-start gap-7 overflow-y-auto p-5 pt-3">
      <Facts
        rows={[
          ['User', session.user_id || 'Not signed in'],
          ['Browser', browserOf(session.user_agent)],
          ['Window', size?.width ? `${size.width} × ${size.height}` : '–'],
          ['Started', clock(session.started_at)],
          ['Length', mmss(total)],
          ['Pages', pages.length],
          ['Requests', requests.length],
          ['Recording', `${bytes(weight)} compressed`],
          ['Device', <Id key="device">{session.anonymous_id}</Id>],
          ['Session', <Id key="session">{session.session_id}</Id>],
        ]}
      />
      <SheetPart title="What was hidden">
        <p className="text-sm text-pretty text-muted-foreground">Masking happens in the visitor&apos;s browser, before anything is sent: what is hidden never reached Opklar and cannot be shown. Set it with <Code>data-masking</Code> on the script tag (<Code>strict</Code>, <Code>fields</Code> or <Code>off</Code>). Changes apply to new recordings.</p>
        <ul className="mt-3">
          {hidden.map(([what, on, how]) => (
            <li key={what} className="border-t border-foreground/8 py-2.5">
              <span className="flex justify-between gap-3"><span className="font-medium">{what}</span><span className="text-muted-foreground">{on ? 'Hidden' : 'Visible'}</span></span>
              <span className="block text-sm text-pretty text-muted-foreground">{how}</span>
            </li>
          ))}
        </ul>
        {!privacy && <p className="text-sm text-pretty text-muted-foreground">Recorded before the script noted its privacy settings, so masked text or blocks set by the page are not listed.</p>}
      </SheetPart>
    </div>
  )
}
const Id = ({ children }: { children: string }) => <code className="font-mono text-xs">{children}</code>
const Code = ({ children }: { children: ReactNode }) => <code className="font-mono text-xs [overflow-wrap:anywhere] text-foreground">{children}</code>
