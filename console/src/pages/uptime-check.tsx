// The page of one check: is it up, what came back from each place, how fast, and what it does.
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { usePeople } from '@/components/alert-lookups'
import { capital } from '@/components/alert-words'
import { ActionList, type Outcome, StepList } from '@/components/api-steps'
import { TimeSeries } from '@/components/chart'
import { confirmed } from '@/components/confirm'
import { ChangeList } from '@/components/history'
import { BellRing, MoreHorizontal, Pause, Pencil, Play, Trash2 } from '@/components/icons'
import { ChartSkeleton, DataTable, Empty, ErrorBox, Lamp, More, Once, Panel, Segmented, Stat, StatStrip, State } from '@/components/kit'
import { useMetric } from '@/components/metric-chart'
import { CodeBlock } from '@/components/setup'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api, type MetricResult, useApi } from '@/lib/api'
import { ago, clock, dateOf, duration, fmt, moment, percent, roughly, until } from '@/lib/format'
import { useCan, useProjectId } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'
import { CheckDialog } from './uptime-dialog'
import { Address, Strip, usePlaces } from './uptime-parts'
import { slotsOf } from './uptime-strip'
import { bare, brokeAt, certDays, type Check, every, expiring, type Kind, kindOf, lengthOf, type Probe, reachOf, silent, type Spec, standing, upSince, whole, why } from './uptime-words'

type Detail = Check & {
  /** Where a heartbeat's job calls (null for people who cannot edit checks), and when it last did, in ms. */
  heartbeat?: { token: string | null; last_ping: number | null }
  recent: (Probe & { at: string; location: string })[]
  by_location: { location: string; at: string; ok: boolean; status: number; duration_ms: number | null; error: string; avg_ms: number | null; n: number; failed: number; fails: number }[]
}

const DAY = 86_400_000
/** How far back one looks, and how many seconds each bar of a strip then stands for. */
const SPANS = { '24h': { label: '24 hours', ms: DAY, step: 1200 }, '7d': { label: '7 days', ms: 7 * DAY, step: 3 * 3600 }, '30d': { label: '30 days', ms: 30 * DAY, step: 12 * 3600 } }
type Span = keyof typeof SPANS
/** What the time it takes is called: beside its figure, and over its chart. */
const TOOK: Record<Kind, [string, string]> = { web: ['Answers in', 'Time to answer'], tcp: ['Answers in', 'Time to answer'], dns: ['Answers in', 'Time to answer'], steps: ['Takes', 'How long it takes'], browser: ['Takes', 'How long it takes'], beat: ['Runs for', 'How long it runs'] }

/** "24 minutes", for a sentence. */
const inFull = (ms: number) => roughly(ms).replace(/^(\d+)\u00a0(s|min|h)$/, (_, n, u) => `${n} ${{ s: 'second', min: 'minute', h: 'hour' }[u as 's' | 'min' | 'h']}${n === '1' ? '' : 's'}`)
const specOf = ({ id: _i, state: _s, uptime: _u, response: _r, cert_expires_at: _c, bars: _b, recent: _q, by_location: _l, heartbeat: _h, ...spec }: Detail): Spec => spec

export function CheckPage() {
  const { id } = useParams({ from: '/uptime/$id' })
  const answer = useApi<Detail>(`/v1/uptime/${id}`, {}, { refetchInterval: 15_000 })
  if (answer.data?.id === id) return <CheckView key={id} c={whole(answer.data)} failed={answer.error} />
  return (
    <>
      <PageBar title="Check" />
      <div className="page"><Once of={[{ error: answer.error }]} rows={8}>{null}</Once></div>
    </>
  )
}

/** `failed`: why the last answer did not come; what is shown is then the one before it. */
function CheckView({ c, failed }: { c: Detail; failed: Error | null }) {
  const canEdit = useCan('alerts:write')
  const { nameOf } = usePlaces()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [span, setSpan] = useState<Span>(c.interval_seconds > 6 * 3600 ? '30d' : c.interval_seconds > 1800 ? '7d' : '24h')
  const [editing, setEditing] = useState(false)
  const [running, setRunning] = useState(false)
  // What it did when it was run from here: the server keeps no answer of the single steps.
  const [ran, setRan] = useState<Probe>()
  const path = `/v1/uptime/${c.id}`
  const beat = kindOf(c) === 'beat'
  const { tone, words, wrong, cert } = standing(c, nameOf)
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/v1/uptime') })
  const tell = (e: unknown) => void toast.error((e as Error).message)
  const run = async () => {
    setRunning(true)
    try {
      const r = await api<Probe>(`${path}/run`, {}, { method: 'POST' })
      setRan(r)
      if (r.ok) toast.success(`Up: ${r.status ? `${r.status} in ` : ''}${duration(r.duration_ms)}`)
      else toast.error(`Failed: ${why(r.error, c)}`)
      await refresh()
    } catch (e) {
      tell(e)
    } finally {
      setRunning(false)
    }
  }
  const remove = async () => {
    if (!(await confirmed({ title: `Delete “${c.name}”?`, body: 'It is no longer checked, and nobody is told when it fails.', action: 'Delete' }))) return
    await api(path, {}, { method: 'DELETE' }).then(() => navigate({ to: '/uptime' }), tell)
  }
  const pause = () => api(path, {}, { method: 'PUT', body: { ...specOf(c), enabled: !c.enabled } }).then(() => (toast.success(c.enabled ? 'Paused' : 'Resumed'), refresh()), tell)
  const down = tone === 'red'
  // One that fails now says at which step; the runs before kept no word of theirs.
  const broke = brokeAt(c.by_location.find((l) => !l.ok)?.error)
  const known = (steps: unknown[]) => broke && steps.map((_, i) => (i + 1 === broke.n ? { error: why(broke.error, c) } : undefined))
  const where = broke && c.steps?.[broke.n - 1]?.name
  const waiting = beat && !c.heartbeat?.last_ping
  const figures = c.state.status !== 'unknown' && <Figures c={c} />
  // What proves that something is wrong comes before the figures, unless it is one of them: the certificate.
  const first = !wrong || cert

  return (
    <>
      <PageBar title={c.name} state={!failed && <State tone={tone}>{down ? 'Down' : words === 'Up' ? `Up for ${roughly(Date.now() - Date.parse(c.state.since))}` : words}</State>}>
        {canEdit && (
          <>
            {!beat && <Button size="sm" variant="outline" disabled={running} onClick={run}><Play /> {running ? 'Checking…' : 'Check now'}</Button>}
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil /> Edit</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="icon-sm" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link to="/alerts" search={{ create: true, name: `${c.name} is slow`, query: { source: 'uptime', measure: 'duration_ms', stat: 'p95', check: [c.id] } }}><BellRing /> Alert on time taken</Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={pause}>{c.enabled ? <Pause /> : <Play />} {c.enabled ? 'Pause' : 'Resume'}</DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </PageBar>
      <div className="page @container">
        {failed && <ErrorBox error={failed} />}
        <header className="grid grid-cols-[minmax(0,1fr)] gap-5">
          {wrong && <Wrong c={c} sentence={down ? `Down for ${inFull(Date.now() - Date.parse(c.state.since))}${where ? ` at “${where}”: ${why(broke.error, c)}` : `: ${wrong}`}` : wrong[0]!.toUpperCase() + wrong.slice(1)} onAck={() => api(`${path}/ack`, {}, { method: 'PUT' }).then(() => (toast.success('You are on it: nobody else is called'), refresh()), tell)} />}
          <WhatItIs c={c} />
        </header>
        {first && figures}
        {waiting && <CallAddress token={c.heartbeat?.token ?? null} waiting />}
        {!waiting && <Answers c={c} wrong={wrong} span={span} onSpan={setSpan} />}
        {!first && figures}
        {!!c.steps?.length && (
          <Panel title="What it does" actions={!ran?.steps && <span className="text-sm text-muted-foreground">Check now says how long each step takes</span>}>
            <StepList steps={c.steps} results={ran?.steps ?? known(c.steps)} />
          </Panel>
        )}
        {c.browser && <ClickPath c={c} b={c.browser} results={ran?.actions ?? known(c.browser.actions ?? [])} />}
        {c.browser && <Vitals id={c.id} max={c.browser.max_load_ms} />}
        {beat && !waiting && <CallAddress token={c.heartbeat?.token ?? null} />}
        {c.recent.length > 0 && <LastChecks c={c} nameOf={nameOf} />}
        {canEdit && <Panel title="Changes to the check"><ChangeList id={c.id} limit={10} showName={false} /></Panel>}
      </div>
      {editing && <CheckDialog id={c.id} initial={specOf(c)} onClose={() => setEditing(false)} />}
    </>
  )
}

/** What is wrong in one sentence, and who is on it. */
function Wrong({ c, sentence, onAck }: { c: Detail; sentence: string; onAck: () => void }) {
  const canEdit = useCan('alerts:write')
  const person = usePeople()
  const { status, since, acked_at, acked_by, escalated, held } = c.state
  const down = status === 'down'
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="grid min-w-0 flex-1 basis-80 gap-1.5">
        <h2 className="max-w-[44ch] text-2xl font-semibold tracking-[-0.025em] text-pretty">{sentence}</h2>
        {down && <p className="text-muted-foreground">Since {moment(since)}. {acked_at ? `${capital(person(acked_by ?? '').first)} is on it, since ${moment(acked_at)}.` : held ? 'It is planned maintenance: nobody is told before that ends.' : escalated ? 'Nobody is on it yet, so the next person on call was told.' : 'Nobody is on it yet.'}</p>}
      </div>
      {down && !acked_at && canEdit && <Button size="sm" onClick={onAck} title="Nobody else is called until it is up again">I'm on it</Button>}
    </div>
  )
}

/** Its address, how often it is asked and what counts as down. */
function WhatItIs({ c }: { c: Detail }) {
  const kind = kindOf(c)
  const n = c.locations.length
  const often = `every ${every(c.interval_seconds)}${n > 1 ? ` from ${n} places` : ''}`
  const downWhen = kind === 'beat' ? 'a call is late, or says that the job failed' : n > 1 ? { any: 'one of them fails', majority: 'most of them fail', all: 'all of them fail' }[c.quorum] : 'it fails'
  const how = { web: `${c.method} ${often}`, steps: `${c.steps?.length} ${c.steps?.length === 1 ? 'request' : 'requests'} ${often}`, browser: `In a browser ${often}`, tcp: `Connects ${often}`, dns: `Looks up its ${c.dns?.type ?? 'A'} record ${often}`, beat: `Its job calls ${often}${c.grace_seconds ? `, up to ${lengthOf(c.grace_seconds * 1000)} late` : ''}` }[kind]
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 text-muted-foreground">
      {kind !== 'beat' && <Address url={bare(c.url)} label="the address" className="text-foreground" />}
      <p className="text-pretty">
        {how}. Down when {downWhen}{c.failures > 1 && `${kind === 'beat' ? ',' : ''} ${c.failures} times in a row`}.
        {c.state.last_at && kind !== 'beat' && ` Last checked ${ago(c.state.last_at)}.`}
      </p>
    </div>
  )
}

/** The figures one asks for: how fast, how reliable, and until when. */
function Figures({ c }: { c: Detail }) {
  const up = (label: string, v: number | null) => v !== null && <Stat label={label} value={percent(v)} tone={v >= 0.99 ? undefined : v >= 0.95 ? 'warn' : 'error'} />
  const { avg_ms, p95_ms } = c.response
  const days = certDays(c.cert_expires_at)
  const last = c.heartbeat?.last_ping
  const due = last ? last + c.interval_seconds * 1000 : null
  return (
    <StatStrip>
      {last && <Stat label="Last called" value={`${roughly(Date.now() - last)} ago`} hint={moment(last)} />}
      {due && c.enabled && (due > Date.now() ? <Stat label="Next call" value={`in ${roughly(due - Date.now())}`} hint={`due ${until(due)}`} /> : <Stat label="Next call" value={`${roughly(Date.now() - due)} late`} tone="warn" hint={`due ${moment(due)}`} />)}
      {avg_ms !== null && <Stat label={TOOK[kindOf(c)][0]} value={duration(avg_ms)} hint={p95_ms !== null && `p95 ${duration(p95_ms)}`} />}
      {up('Up, 24 hours', c.uptime.day)}
      {up('Up, 7 days', c.uptime.week)}
      {up('Up, 30 days', c.uptime.month)}
      {days !== null && <Stat label="Certificate" value={days < 0 ? 'ended' : `${days} ${days === 1 ? 'day' : 'days'}`} tone={days < 0 ? 'error' : expiring(c) !== null ? 'warn' : undefined} hint={`${days < 0 ? 'on' : 'until'} ${dateOf(c.cert_expires_at!)}`} />}
    </StatStrip>
  )
}

const useByPlace = (id: string, measure: 'failed_share' | 'duration_ms', range: { from: number; to: number }, step: number) =>
  useApi<MetricResult>('/v1/uptime/series', { measure, check: id, group_by: 'location', from: iso(range.from), to: iso(range.to), step }, { refetchInterval: 30_000 })

/** What came back over time, a strip for each place it is checked from, and how long it took. */
function Answers({ c, wrong, span, onSpan }: { c: Detail; wrong?: string; span: Span; onSpan: (s: Span) => void }) {
  const { nameOf, removed } = usePlaces()
  const kind = kindOf(c)
  const beat = kind === 'beat'
  // Moves on with the minute, so that all three ask for the same time.
  const to = Math.ceil(Date.now() / 60_000) * 60_000
  const range = { from: to - SPANS[span].ms, to }
  const failed = useByPlace(c.id, 'failed_share', range, SPANS[span].step)
  const took = useByPlace(c.id, 'duration_ms', range, SPANS[span].step)
  const mean = useMetric({ source: 'uptime', check: [c.id], measure: 'duration_ms', stat: 'avg' }, range)
  // Until another span has come, the strips still show the one before it.
  const drawn = Object.values(SPANS).find((s) => s.step === failed.data?.interval_seconds) ?? SPANS[span]
  const step = drawn.step * 1000
  // Its series carry the name of a place; one that was removed has only its id.
  const pointsOf = (a: typeof failed, place: string) => a.data?.series.find((s) => s.labels.location === nameOf(place))?.points ?? []
  const rows = [...new Set([...c.locations, ...c.by_location.map((l) => l.location)])]
    .map((id) => {
      const times = new Map(pointsOf(took, id))
      const bars = pointsOf(failed, id).flatMap(([t, v]) => (v === null ? [] : { t: t * 1000, n: 1, failed: v, avg_ms: times.get(t) ?? null }))
      const now = c.by_location.find((l) => l.location === id)
      return { id, name: beat ? 'The job' : nameOf(id), now, down: c.enabled && c.locations.includes(id) && now?.ok === false, slots: slotsOf(bars, { step, count: drawn.ms / step, reach: reachOf(c), upSince: upSince(c) }) }
    })
    .sort((a, b) => Number(b.down) - Number(a.down))
  const line = mean.series[0]
  const row = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1.5 @3xl:grid-cols-[14rem_minmax(0,1fr)_5rem]'
  return (
    <>
      <Panel title={beat ? 'Calls' : c.locations.length > 1 ? 'Answers, by place' : 'Answers'} actions={<Segmented label="How far back" value={span} onChange={onSpan} options={(Object.keys(SPANS) as Span[]).map((k) => ({ value: k, label: SPANS[k].label }))} />}>
        <Once of={[failed]} rows={Math.max(1, rows.length)}>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-4 @3xl:gap-3.5">
            {rows.map(({ id, name, now, down, slots }) => {
              const bad = slots.filter((s) => s.tone === 'red' || s.tone === 'amber').length
              const said = removed(id) ? { words: 'this place was removed', tone: 'text-warn' } : trouble(c, id, now, wrong)
              return (
                <li key={id} className={row}>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{name}</span>
                    {said && <span className={cn('block truncate text-sm text-muted-foreground', said.tone)} title={said.words}>{said.words}</span>}
                  </span>
                  <Strip slots={slots} down={down} label={`${name}, last ${drawn.label}: ${bad ? `trouble in ${bad} of ${slots.length} stretches of ${lengthOf(step)}` : slots.some((s) => s.tone === 'green') ? 'no trouble' : 'no answer yet'}`} className="h-7 @max-3xl:order-1 @max-3xl:col-span-2" />
                  <span className="num text-right text-muted-foreground">{!beat && now && duration(now.avg_ms)}</span>
                </li>
              )
            })}
            <li aria-hidden className={cn(row, 'text-xs text-muted-foreground @max-3xl:hidden')}>
              <span />
              <span className="flex justify-between"><span>{moment(rows[0]!.slots[0]!.from)}</span><span>now</span></span>
            </li>
          </ul>
        </Once>
      </Panel>
      {mean.result.isLoading ? <ChartSkeleton height={200} /> : line?.values.some((v) => v !== null) && (
        <Panel title={TOOK[kind][1]}>
          <TimeSeries times={mean.times} series={[{ ...line, label: 'average' }]} label={rows.length > 1 ? 'Average of all places' : 'Average'} height={200} format={(v) => mean.format(v)} markers={c.state.status === 'down' ? [{ at: Date.parse(c.state.since) / 1000, label: 'Down', bad: true }] : []} />
        </Panel>
      )}
    </>
  )
}

/** What is wrong with a place, or was within the day; `said` stands over the page already. One that only ever answered needs no words. */
function trouble(c: Detail, id: string, now?: Detail['by_location'][number], said = ''): { words: string; tone?: string } | undefined {
  if (!c.locations.includes(id)) return { words: 'no longer checked from here' }
  if (now && !now.ok) {
    const reason = why(now.error || 'no answer', c)
    const often = now.fails > 1 && `${fmt(now.fails)} failures in a row`
    return { words: [(!often || !said.includes(reason)) && reason, often].filter(Boolean).join(', '), tone: 'text-error' }
  }
  if (kindOf(c) !== 'beat') {
    const heard = now?.at ?? c.state.locations?.[id]?.last_at
    if (!heard) return { words: 'no answer yet' }
    if (c.enabled && silent(c, heard)) return { words: `silent for ${roughly(Date.now() - Date.parse(heard))}`, tone: 'text-warn' }
  }
  if (now?.failed) return { words: `${fmt(now.failed)} of ${fmt(now.n)} failed in 24 hours` }
}

/** The click path of a browser check, beside the page as it was when the check last failed. */
function ClickPath({ c, b, results }: { c: Detail; b: NonNullable<Spec['browser']>; results?: (Outcome | undefined)[] }) {
  const first = [{ action: 'goto' as const, value: c.url }, ...(b.wait_for ? [{ action: 'wait_for' as const, selector: b.wait_for }] : []), ...(b.text_contains ? [{ action: 'expect_text' as const, value: b.text_contains }] : [])]
  // The server keeps the picture for a week: there is one to ask for only if something failed in that time.
  const week = useApi<MetricResult>('/v1/uptime/series', { measure: 'failed_share', check: c.id }).data
  const failed = week?.series.some((s) => s.points.some(([, share]) => share))
  return (
    <div className={cn('grid grid-cols-[minmax(0,1fr)] items-start gap-x-14 gap-y-11', failed && '@4xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]')}>
      <Panel title="What it does">
        <ActionList actions={[...first, ...(b.actions ?? [])]} results={results && [...first.map(() => undefined), ...results]} />
        {week && !failed && <p className="pt-4 text-sm text-muted-foreground">It has not failed in the last week. When it does, the page it saw is kept here.</p>}
      </Panel>
      {/* Another failure has another picture. */}
      {failed && <LastFailure key={c.recent.find((r) => !r.ok)?.at} c={c} />}
    </div>
  )
}

/** The page as the browser saw it when the check last failed: fetched with the project's header, shown from memory. */
function LastFailure({ c }: { c: Detail }) {
  const { id } = c
  const project = useProjectId()
  const { nameOf } = usePlaces()
  const [shot, setShot] = useState<{ url: string; at: string; from: string } | null>()
  useEffect(() => {
    let url = ''
    fetch(`/v1/uptime/${id}/screenshot`, { headers: project ? { 'x-oriel-project': project } : {}, credentials: 'same-origin' })
      .then(async (r) => {
        if (!r.ok) return setShot(null)
        url = URL.createObjectURL(await r.blob())
        setShot({ url, at: r.headers.get('x-taken-at') ?? '', from: r.headers.get('x-taken-from') ?? 'server' })
      })
      .catch(() => setShot(null))
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, project])
  const said = shot && c.recent.find((r) => !r.ok && r.location === shot.from && Math.abs(Date.parse(r.at) - Date.parse(shot.at)) < 1000)?.error
  return (
    <Panel title="When it last failed" bodyClassName="grid gap-3" actions={shot && <span className="text-sm text-muted-foreground">{moment(shot.at)}, {shot.from === 'server' ? 'from this server' : `from ${nameOf(shot.from)}`}</span>}>
      {said && <p className="text-sm text-pretty text-error">{why(said, c)}</p>}
      {shot ? (
        <a href={shot.url} target="_blank" rel="noreferrer"><img src={shot.url} alt="The page when the check last failed" className="w-full rounded-xl ring-1 ring-foreground/10" /></a>
      ) : shot === null ? (
        <Empty slim title="There is no picture of it">It failed before the browser had the page.</Empty>
      ) : (
        <div className="placeholder aspect-[8/5] rounded-xl" aria-busy aria-label="Loading the picture" />
      )}
    </Panel>
  )
}

type VitalsPoint = { t: number; ttfb_ms: number | null; lcp_ms: number | null; cls: number | null; load_ms: number | null }
/** How the page loaded in this check's browser over the last week: p75 of each stretch, against how long it may take. */
function Vitals({ id, max }: { id: string; max: number }) {
  const { data } = useApi<{ step: number; points: VitalsPoint[] }>(`/v1/uptime/${id}/vitals`)
  if (!data?.points.length) return null
  // The whole week, so that one run does not stretch over all of it.
  const { step, points } = data
  const n = Math.ceil((7 * DAY) / 1000 / step)
  const end = Math.ceil(Date.now() / 1000 / step) * step
  const times = Array.from({ length: n + 1 }, (_, i) => end - (n - i) * step)
  const at = new Map(points.map((p) => [p.t, p]))
  const line = (label: string, key: 'lcp_ms' | 'ttfb_ms' | 'load_ms', color: string) => ({ label, color, values: times.map((t) => at.get(t)?.[key] ?? null) })
  const shift = points.at(-1)!.cls
  return (
    <Panel title="How it loads, last 7 days" actions={<More to="/web-vitals">What visitors get</More>}>
      <TimeSeries times={times} series={[line('Largest paint (LCP)', 'lcp_ms', 'var(--s1)'), line('First byte (TTFB)', 'ttfb_ms', 'var(--s2)'), line('Loaded', 'load_ms', 'var(--s3)')]} format={(v) => duration(v)} height={200} limit={max ? { value: max, label: `Fails when loaded after ${lengthOf(max)}` } : undefined} />
      {shift != null && <p className="num pt-2 text-sm text-muted-foreground">Layout shift (CLS) {shift.toFixed(3)}</p>}
    </Panel>
  )
}

/** Where a heartbeat's job calls: when it has run, and around the run if it can. */
function CallAddress({ token, waiting = false }: { token: string | null; waiting?: boolean }) {
  const url = `${location.origin}/v1/heartbeat/${token}`
  return (
    <Panel title={waiting ? 'Have the job call this address' : 'How the job calls'} bodyClassName="grid grid-cols-[minmax(0,1fr)] gap-3 max-w-[46rem]">
      {token ? (
        <>
          <CodeBlock code={`# when the job has run\ncurl -fsS -m 10 --retry 3 ${url}\n\n# or around it, with how long it ran and why it failed\nurl=${url}\ncurl -fsS -m 10 $url/start\nif ./backup.sh 2> err.txt; then curl -fsS -m 10 $url\nelse curl -fsS -m 10 --data-binary @err.txt $url/fail; fi`} />
          <p className="text-pretty text-muted-foreground">GET or POST, both will do. Whoever has this address can report for the job: keep it with the job's secrets.</p>
        </>
      ) : (
        <p className="text-muted-foreground">Its address is private: people who can change checks see it here.</p>
      )}
    </Panel>
  )
}

/** The single answers, newest first: ten of them, until one asks for all. */
function LastChecks({ c, nameOf }: { c: Detail; nameOf: (id: string) => string }) {
  const [only, setOnly] = useState<'all' | 'failed'>('all')
  const [more, setMore] = useState(false)
  const beat = kindOf(c) === 'beat'
  const places = new Set(c.recent.map((r) => r.location)).size > 1
  const failed = c.recent.filter((r) => !r.ok)
  const mixed = failed.length > 0 && failed.length < c.recent.length
  const rows = mixed && only === 'failed' ? failed : c.recent
  return (
    <Panel title={beat ? 'Last calls' : 'Last checks'} actions={mixed && <Segmented label="Which" value={only} onChange={setOnly} options={[{ value: 'all', label: 'All' }, { value: 'failed', label: 'Failed' }]} />}>
      {/* Sorted are all of them, in sight the first ten. */}
      <div className={more ? undefined : '[&_tbody_tr:nth-child(n+11)]:hidden'}>
        <DataTable
          rows={rows}
          // Two places can answer in the same instant.
          rowKey={(r) => r.at + r.location}
          columns={[
            { key: 'at', header: 'When', cell: (r) => <span className="num inline-flex items-center gap-2.5 font-normal"><Lamp tone={r.ok ? 'green' : 'red'} says={r.ok ? 'good' : 'failed'} />{clock(r.at).replace(/\.\d{3}/, '')}</span>, sort: (r) => r.at, width: 'min(14rem, 30cqw)' },
            ...(places ? [{ key: 'from', header: 'From', cell: (r: Detail['recent'][number]) => nameOf(r.location), sort: (r: Detail['recent'][number]) => nameOf(r.location), width: 'min(12rem, 22cqw)' }] : []),
            // A reason takes what the others leave: a line, or two on a phone.
            { key: 'back', header: beat ? 'What it said' : 'Answer', cell: (r) => (r.ok ? (beat ? 'It has run' : r.status || 'It answered') : <span className="block py-1.5"><span className="line-clamp-2 w-0 min-w-full [overflow-wrap:anywhere] whitespace-normal text-error @2xl:line-clamp-1" title={r.error}>{why(r.error || 'no answer', c)}</span></span>) },
            { key: 'took', header: beat ? 'Ran for' : 'Took', cell: (r) => (r.duration_ms ? duration(r.duration_ms) : ''), sort: (r) => r.duration_ms, align: 'right', width: 'min(7rem, 18cqw)' },
          ]}
        />
      </div>
      {rows.length > 10 && !more && <Button variant="ghost" size="sm" className="mt-2 -ml-3.5 text-muted-foreground" onClick={() => setMore(true)}>Show all {rows.length}</Button>}
    </Panel>
  )
}
