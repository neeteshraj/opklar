import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { SearchField } from '@/components/filters'
import { AlertTriangle, Bug, ChevronDown, ChevronRight, Route, ScrollText } from '@/components/icons'
import { CopyButton, Empty, ErrorBox, Lamp, Loading, Panel, Segmented, State, Tag } from '@/components/kit'
import { LogRows } from '@/components/log-rows'
import { ProtocolBadge } from '@/components/protocol-badge'
import { ProfileLinks, ReplayLink } from '@/components/replay-links'
import { PageBar } from '@/components/shell'
import { Beside, Facts, KeyValues, SheetPart, SideSheet } from '@/components/side-sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ApiError, type LogLine, type LogPage, type Trace, type TraceSpan, useApi } from '@/lib/api'
import { clock, compact, duration } from '@/lib/format'
import { spanProtocol } from '@/lib/protocol'
import { criticalPath, lasting, type Place, repeats, selfTimes, timeByPlace } from '@/lib/trace-analysis'
import { cn } from '@/lib/utils'

/** A line of the waterfall: a span, or a run of one and the same call, folded into the first of them. */
type Row = { span: TraceSpan; depth: number; children: number; run?: TraceSpan[] }

/** Depth-first order of the span tree; spans whose parent is missing are treated as roots. */
function flatten(spans: TraceSpan[], folded: Set<string>, runs?: Map<string, TraceSpan[]>, opened?: Set<string>): Row[] {
  const byId = new Set(spans.map((s) => s.span_id))
  const children = new Map<string, TraceSpan[]>()
  for (const s of spans) {
    const parent = s.parent_span_id && byId.has(s.parent_span_id) ? s.parent_span_id : ''
    const siblings = children.get(parent)
    if (siblings) siblings.push(s)
    else children.set(parent, [s])
  }
  const out: Row[] = []
  const walk = (parent: string, depth: number) => {
    const inRun = new Set<string>()
    for (const s of (children.get(parent) ?? []).sort((a, b) => a.offset_ms - b.offset_ms)) {
      if (inRun.has(s.span_id)) continue
      const run = runs?.get(s.span_id)
      if (run) {
        for (const r of run) inRun.add(r.span_id)
        out.push({ span: s, depth, children: 0, run })
        if (opened?.has(s.span_id)) for (const r of run) out.push({ span: r, depth: depth + 1, children: 0 })
        continue
      }
      const kids = children.get(s.span_id)?.length ?? 0
      out.push({ span: s, depth, children: kids })
      if (!folded.has(s.span_id)) walk(s.span_id, depth + 1)
    }
  }
  walk('', 0)
  return out
}

/** The failed spans that no failed call of their own explains: where a failure began. */
const failedFirst = (spans: TraceSpan[]) => {
  const failed = spans.filter((s) => s.status_code === 2)
  const explained = new Set(failed.map((s) => s.parent_span_id))
  return new Set(failed.filter((s) => !explained.has(s.span_id)).map((s) => s.span_id))
}

/** Where most of the time went is ink, the next grey, the rest lighter: the same in the bar on top and on every line. */
const SHADES = ['var(--foreground)', 'var(--spark)', 'var(--bar)']
const shade = (rank: number) => SHADES[Math.min(Math.max(rank, 0), SHADES.length - 1)]!
const TICKS = [0, 0.25, 0.5, 0.75, 1]
const statementOf = (s: TraceSpan) => s.attributes['db.query.text'] ?? s.attributes['db.statement']

export function TracePage() {
  const { traceId } = useParams({ from: '/traces/$traceId' })
  const { span: selectedId } = useSearch({ from: '/traces/$traceId' })
  const navigate = useNavigate({ from: '/traces/$traceId' })
  const { data, error, isLoading } = useApi<Trace>(`/v1/traces/${traceId}`)
  const missing = error instanceof ApiError && error.status === 404
  const [folded, setFolded] = useState<Set<string>>(new Set())
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const [onlyPath, setOnlyPath] = useState(false)
  const [onlyPlace, setOnlyPlace] = useState<string>()
  const [view, setView] = useState<'waterfall' | 'flame'>('waterfall')
  const [query, setQuery] = useState('')
  const found = useMemo(() => {
    if (!data) return null
    const places = timeByPlace(data.spans)
    return {
      places,
      rankOf: new Map(places.flatMap((p, i) => p.spans.map((s) => [s.span_id, i] as const))),
      runs: repeats(data.spans),
      self: selfTimes(data.spans),
      path: criticalPath(data.spans),
      // Failed by themselves: the spans above them failed because of them.
      origins: failedFirst(data.spans),
      root: data.spans.reduce((a, b) => (b.offset_ms < a.offset_ms || (b.offset_ms === a.offset_ms && b.duration_ms > a.duration_ms) ? b : a)),
    }
  }, [data])
  const everything = useMemo(() => (data ? flatten(data.spans, new Set()) : []), [data])
  const rows = useMemo(() => (data ? flatten(data.spans, folded, found?.runs, opened) : []), [data, folded, found, opened])
  // A link to one call of a run opens the run, so that the call is there to see.
  useEffect(() => {
    for (const [first, run] of found?.runs ?? []) if (selectedId && selectedId !== first && run.some((s) => s.span_id === selectedId)) setOpened((o) => new Set(o).add(first))
  }, [found, selectedId])
  const selected = data?.spans.find((s) => s.span_id === selectedId) ?? null
  const select = (id: string | undefined) => navigate({ search: { span: id }, replace: true })
  const total = data?.duration_ms || 1
  const errors = data?.spans.filter((s) => s.status_code === 2).length ?? 0
  // The trace's logs, read once: counted on each span's row, listed under the waterfall and in the span panel.
  const logs = useApi<LogPage>(`/v1/logs`, { trace_id: traceId, limit: 1000 })
  const logsBySpan = useMemo(() => {
    const m = new Map<string, LogLine[]>()
    for (const l of logs.data?.logs ?? []) m.set(l.span_id, [...(m.get(l.span_id) ?? []), l])
    return m
  }, [logs.data])
  // What is asked for stays; the rest fades: by the text of the search, the place pressed, the critical path.
  const lit = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!data || !found || (!q && !onlyPath && !onlyPlace)) return undefined
    const place = found.places.find((p) => p.name === onlyPlace)
    return new Set(
      data.spans.filter((s) => (!q || `${s.name} ${s.service} ${s.span_id}`.toLowerCase().includes(q)) && (!onlyPath || found.path.has(s.span_id)) && (!place || place.spans.includes(s))).map((s) => s.span_id),
    )
  }, [data, found, query, onlyPath, onlyPlace])
  const toggle = (set: (f: (old: Set<string>) => Set<string>) => void, id: string) =>
    set((old) => {
      const next = new Set(old)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const often = [...(found?.runs.values() ?? [])].filter((r) => r.length >= 10).sort((a, b) => lasting(b) - lasting(a))[0]

  return (
    <>
      <PageBar
        title={found?.root.name ?? 'Trace'}
        state={data && (errors ? <State tone="red">{duration(data.duration_ms)}, {errors} {errors === 1 ? 'span' : 'spans'} failed</State> : <span className="num">{duration(data.duration_ms)}</span>)}
      >
        <ReplayLink traceId={traceId} />
        <ProfileLinks traceId={traceId} />
        <Button asChild variant="outline" size="sm"><Link to="/logs" search={{ trace_id: traceId }}><ScrollText /> Logs</Link></Button>
        {errors > 0 && (
          // All retention: the trace may be older than the exceptions page's default day.
          <Button asChild variant="outline" size="sm"><Link to="/exceptions" search={{ trace_id: traceId, status: 'all', range: '7d' }}><Bug /> Exceptions</Link></Button>
        )}
      </PageBar>
      {!data || !found ? (
        <div className="page">
          {isLoading ? (
            <Loading rows={12} />
          ) : missing ? (
            <Empty icon={<Route />} title="No trace with this id">
              <p>Traces are kept for 15 days, and a trace only shows once its spans arrive: a few seconds after the request ends.</p>
              <Button asChild variant="outline" size="sm" className="mt-4"><Link to="/traces">Search traces</Link></Button>
            </Empty>
          ) : (
            <ErrorBox error={error} />
          )}
        </div>
      ) : (
        <Beside
          className="gap-9"
          sheet={selected && (
            <SpanPanel
              key={selected.span_id}
              span={selected}
              place={found.places[found.rankOf.get(selected.span_id) ?? 0]!}
              self={found.self.get(selected.span_id) ?? 0}
              run={found.runs.get(selected.span_id)}
              onPath={found.path.has(selected.span_id)}
              lines={logsBySpan.get(selected.span_id) ?? []}
              onClose={() => select(undefined)}
            />
          )}
        >
            <div className="grid gap-4">
              <Places places={found.places} chosen={onlyPlace} onChoose={(name) => setOnlyPlace(name === onlyPlace ? undefined : name)} />
              <p className="num flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted-foreground">
                <span>Began {clock(data.start)}</span>
                <span>{compact(data.spans.length)} {data.spans.length === 1 ? 'span' : 'spans'}</span>
                <span className="inline-flex items-center gap-1">Id <code className="font-mono text-xs">{traceId}</code><CopyButton value={traceId} label="the trace id" className="-my-2 size-7" /></span>
              </p>
              {often && (
                <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 rounded-xl bg-panel px-4 py-3">
                  <Lamp tone="amber" className="self-center" />
                  <span className="min-w-0 flex-1 basis-80">
                    {often[0]!.service} makes the same {statementOf(often[0]!) ? 'query' : 'call'} {compact(often.length)} times in this request, {duration(lasting(often))} in all: <code className="font-mono text-xs break-words">{statementOf(often[0]!) ?? often[0]!.name}</code>
                  </span>
                  <Button variant="link" size="sm" onClick={() => select(often[0]!.span_id)}>See it</Button>
                </p>
              )}
            </div>

            <section aria-label="Spans of the trace" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Segmented label="View" value={view} onChange={setView} options={[{ value: 'waterfall', label: 'Waterfall' }, { value: 'flame', label: 'Flame graph' }]} />
                <Button variant={onlyPath ? 'default' : 'outline'} size="sm" aria-pressed={onlyPath} onClick={() => setOnlyPath(!onlyPath)} title="The spans the trace's end waited on: speeding up anything else does not make it faster">
                  <Route /> Critical path
                </Button>
                <div className="relative ml-auto flex items-center gap-3">
                  {query.trim() && lit && <span className="num text-sm text-muted-foreground">{lit.size} of {data.spans.length}</span>}
                  <SearchField value={query} onChange={setQuery} placeholder="Find spans" label="Find spans by name, service or id" className="w-52" />
                </div>
              </div>
              {view === 'flame' ? (
                <Flame rows={everything} total={total} selectedId={selectedId} lit={lit} rankOf={found.rankOf} origins={found.origins} onSelect={select} />
              ) : (
                <div role="tree" aria-label="Spans" className="min-w-0">
                  <div className="sticky top-[4.5rem] z-10 grid h-8 grid-cols-[minmax(0,1fr)] border-b border-input bg-background text-xs text-faint @2xl:grid-cols-[minmax(15rem,36%)_minmax(0,1fr)_4.75rem]" aria-hidden>
                    <span className="@max-2xl:hidden" />
                    <span className="relative">
                      {TICKS.map((t) => <span key={t} className="num absolute bottom-1.5" style={t === 1 ? { right: 0 } : { left: `${t * 100}%` }}>{duration(total * t)}</span>)}
                    </span>
                  </div>
                  <div className="pt-1">
                    {rows.map((r) => (
                      <SpanRow
                        key={`${r.span.span_id}${r.run ? ' run' : ''}`}
                        origin={(r.run ?? [r.span]).some((s) => found.origins.has(s.span_id))}
                        row={r}
                        total={total}
                        place={found.places[found.rankOf.get(r.span.span_id) ?? 0]!}
                        color={shade(found.rankOf.get(r.span.span_id) ?? 9)}
                        open={r.run ? opened.has(r.span.span_id) : r.children ? !folded.has(r.span.span_id) : undefined}
                        onToggle={() => toggle(r.run ? setOpened : setFolded, r.span.span_id)}
                        selected={r.span.span_id === selectedId}
                        faded={!!lit && !(r.run ?? [r.span]).some((s) => lit.has(s.span_id))}
                        lines={r.run ? r.run.flatMap((s) => logsBySpan.get(s.span_id) ?? []) : logsBySpan.get(r.span.span_id)}
                        onSelect={() => select(r.span.span_id === selectedId ? undefined : r.span.span_id)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </section>
            <TraceLogs lines={logs.data?.logs ?? []} spans={data.spans} selectedId={selectedId} onSelect={select} />
        </Beside>
      )}
    </>
  )
}

/** Where the time was spent: one bar for the whole trace, and each place with its part of it. Press one to see its spans. */
function Places({ places, chosen, onChoose }: { places: Place[]; chosen?: string; onChoose: (name: string) => void }) {
  const total = places.reduce((n, p) => n + p.ms, 0)
  if (!total) return null
  return (
    <div className="grid gap-3">
      <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={`Time spent: ${places.map((p) => `${p.name} ${duration(p.ms)}`).join(', ')}`}>
        {places.map((p, i) => <span key={p.name} className={cn('min-w-0.5 transition-opacity', chosen && chosen !== p.name && 'opacity-25')} style={{ width: `${(p.ms / total) * 100}%`, background: shade(i) }} />)}
      </div>
      <div className="-mx-2 flex flex-wrap gap-x-3 gap-y-0.5">
        {places.map((p, i) => (
          <button key={p.name} type="button" aria-pressed={chosen === p.name} onClick={() => onChoose(p.name)} title={p.waits ? 'Waiting for it' : 'In the service itself'} className="inline-flex items-center gap-2 rounded-full px-2 py-1 hover:bg-fill aria-pressed:bg-fill">
            <span className="size-[9px] shrink-0 rounded-full" style={{ background: shade(i) }} />
            <span className="font-semibold">{p.name}</span>
            <span className="num text-muted-foreground">{duration(p.ms)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function SpanRow({ row, total, place, color, origin, open, onToggle, selected, faded, lines, onSelect }: { row: Row; total: number; place: Place; color: string; origin: boolean; open?: boolean; onToggle: () => void; selected: boolean; faded: boolean; lines?: LogLine[]; onSelect: () => void }) {
  const { span: s, depth, run, children } = row
  const failed = (run ?? [s]).some((x) => x.status_code === 2)
  const ends = run ? Math.max(...run.map((x) => x.offset_ms + x.duration_ms)) : s.offset_ms + s.duration_ms
  const left = (s.offset_ms / total) * 100
  const width = Math.max(((ends - s.offset_ms) / total) * 100, 0.15)
  // A failure is red where it began, and pale where it was only passed on.
  const bar = origin ? 'var(--red)' : failed ? 'color-mix(in oklab, var(--red) 38%, var(--background))' : color
  const protocol = spanProtocol(s.attributes)
  const took = duration(run ? lasting(run) : s.duration_ms)
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for the span a link points to.
  const scroll = useMemo(() => (el: HTMLElement | null) => { if (selected) el?.scrollIntoView({ block: 'nearest' }) }, [])
  return (
    <div
      ref={scroll}
      role="treeitem"
      aria-selected={selected}
      aria-expanded={open}
      aria-level={depth + 1}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), onSelect())
        if ((e.key === 'ArrowRight' && open === false) || (e.key === 'ArrowLeft' && open)) onToggle()
        const next = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.key === 'ArrowUp' ? e.currentTarget.previousElementSibling : null
        if (next) (e.preventDefault(), (next as HTMLElement).focus())
      }}
      className={cn('log-row -mx-3 grid min-h-[30px] cursor-pointer scroll-my-28 grid-cols-[minmax(0,1fr)] items-center gap-y-1 rounded-lg px-3 focus-visible:-outline-offset-2 @max-2xl:py-1.5 @2xl:grid-cols-[minmax(15rem,36%)_minmax(0,1fr)_4.75rem]', selected ? 'bg-fill' : 'hover:bg-row-hover')}
    >
      <div className={cn('flex min-w-0 items-center gap-1.5 pr-4 transition-opacity @max-2xl:pr-0', faded && 'opacity-40')} style={{ paddingLeft: Math.min(depth, 12) * 14 }}>
        {open === undefined ? (
          <span className="w-5 shrink-0" />
        ) : (
          <button type="button" tabIndex={-1} aria-label={open ? 'Fold' : 'Unfold'} onClick={(e) => (e.stopPropagation(), onToggle())} className="grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-fill-hover hover:text-foreground">
            {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          </button>
        )}
        <span className="max-w-[45%] shrink-0 truncate font-semibold">{place.name}</span>
        <span className="truncate text-muted-foreground">{s.name}</span>
        {run && <Tag tone="amber">{compact(run.length)} times</Tag>}
        {failed && <AlertTriangle className="size-3.5 shrink-0 text-error" aria-label="failed" />}
        {protocol && protocol.protocol !== 'http' && protocol.protocol !== 'db' && <ProtocolBadge {...protocol} />}
        <LogCount lines={lines} />
        {children > 0 && !open && <span className="num shrink-0 text-xs text-muted-foreground">{children} within</span>}
        <span className="num ml-auto pl-2 text-sm text-muted-foreground @2xl:hidden">{took}</span>
      </div>
      <div className="relative h-2.5">
        <span
          className={cn('absolute inset-y-0 min-w-[3px] rounded-[3px] transition-opacity', faded && 'opacity-20')}
          style={{ left: `${left}%`, width: `${width}%`, background: run ? `repeating-linear-gradient(90deg, ${bar} 0 2.5px, transparent 2.5px 4px)` : bar }}
        />
      </div>
      <span className={cn('num text-right text-sm text-muted-foreground @max-2xl:hidden', origin && 'font-semibold text-error', faded && 'opacity-40')}>{took}</span>
    </div>
  )
}

/**
 * The trace as a flame graph: each span a bar under its parent, as wide as it ran, so the shape of the whole request
 * shows at once, in the shades of the bar on top. Double-click a span to zoom the axis to it; its ancestors stay on
 * top, cut to the window.
 */
function Flame({ rows, total, selectedId, lit, rankOf, origins, onSelect }: { rows: Row[]; total: number; selectedId?: string; lit?: Set<string>; rankOf: Map<string, number>; origins: Set<string>; onSelect: (id: string | undefined) => void }) {
  const [zoomId, setZoomId] = useState<string>()
  const zoomed = rows.find((r) => r.span.span_id === zoomId)?.span
  const from = zoomed?.offset_ms ?? 0
  const to = zoomed ? zoomed.offset_ms + Math.max(zoomed.duration_ms, 0.001) : total
  const width = to - from
  const visible = rows.filter(({ span: s }) => s.offset_ms + s.duration_ms > from && s.offset_ms < to)
  // Concurrent siblings would draw over each other at one depth: each span takes the first row under its
  // parent where nothing else is running at the same time.
  const lanes = useMemo(() => {
    const lane = new Map<string, number>()
    const used: [number, number][][] = []
    for (const { span: s } of rows) {
      const start = s.offset_ms
      const end = s.offset_ms + Math.max(s.duration_ms, 0.001)
      let row = s.parent_span_id && lane.has(s.parent_span_id) ? lane.get(s.parent_span_id)! + 1 : 0
      while (used[row]?.some(([a, b]) => start < b && end > a)) row++
      ;(used[row] ??= []).push([start, end])
      lane.set(s.span_id, row)
    }
    return lane
  }, [rows])
  const depth = Math.max(0, ...visible.map((r) => lanes.get(r.span.span_id) ?? 0)) + 1
  // The way back out: each ancestor of the zoomed span, outermost first.
  const parents = new Map(rows.map((r) => [r.span.span_id, r.span]))
  const trail: TraceSpan[] = []
  for (let s = zoomed; s; s = s.parent_span_id ? parents.get(s.parent_span_id) : undefined) trail.unshift(s)
  const step = 'max-w-[28ch] truncate rounded-full px-2.5 py-1 hover:bg-fill hover:text-foreground'
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <div className="-ml-2.5 flex min-h-7 flex-wrap items-center text-sm text-muted-foreground">
        <button type="button" onClick={() => setZoomId(undefined)} className={cn(step, !zoomed && 'font-medium text-foreground')}>Whole trace</button>
        {trail.map((s) => (
          <span key={s.span_id} className="flex min-w-0 items-center">
            <ChevronRight className="size-3" />
            <button type="button" onClick={() => setZoomId(s.span_id)} className={cn(step, s === zoomed && 'font-medium text-foreground')}>{s.name}</button>
          </span>
        ))}
        <span className="ml-auto pl-3">{zoomed ? `${duration(width)} of ${duration(total)}` : 'Double-click a span to zoom in'}</span>
      </div>
      <div className="relative h-5 border-b border-input text-xs text-faint" aria-hidden>
        {TICKS.map((t) => <span key={t} className="num absolute" style={t === 1 ? { right: 0 } : { left: `${t * 100}%` }}>{duration(from + width * t)}</span>)}
      </div>
      <div className="relative" style={{ height: depth * 26 }} role="list" aria-label="Spans as a flame graph">
        {visible.map(({ span: s }) => {
          const start = Math.max(s.offset_ms, from)
          const end = Math.min(s.offset_ms + s.duration_ms, to)
          const w = Math.max(((end - start) / width) * 100, 0.2)
          const failed = s.status_code === 2
          const most = rankOf.get(s.span_id) === 0
          return (
            <button
              type="button"
              role="listitem"
              key={s.span_id}
              onClick={() => onSelect(s.span_id === selectedId ? undefined : s.span_id)}
              onDoubleClick={() => setZoomId(s.span_id === zoomId ? zoomed?.parent_span_id || undefined : s.span_id)}
              title={`${s.service} ${s.name}: ${duration(s.duration_ms)}`}
              className={cn(
                'absolute flex h-6 items-center overflow-hidden rounded-[5px] border-r border-background px-2 text-left text-xs whitespace-nowrap transition-opacity hover:opacity-80',
                origins.has(s.span_id) ? 'bg-red text-[#0c0e12]' : failed ? 'bg-red-soft text-foreground' : most ? 'bg-foreground text-background' : 'bg-bar text-foreground',
                s.span_id === selectedId && 'z-10 ring-2 ring-ring ring-offset-2 ring-offset-background',
                lit && !lit.has(s.span_id) && 'opacity-25',
              )}
              style={{ top: (lanes.get(s.span_id) ?? 0) * 26, left: `${((start - from) / width) * 100}%`, width: `${w}%` }}
            >
              {w > 6 && <span className="num truncate"><span className="font-semibold">{s.name}</span> {duration(s.duration_ms)}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** One span: how long, how it ended, what it said and all it carries. Beside the waterfall, or over it on a narrow screen. */
function SpanPanel({ span, place, self, run, onPath, lines, onClose }: { span: TraceSpan; place: Place; self: number; run?: TraceSpan[]; onPath: boolean; lines: LogLine[]; onClose: () => void }) {
  const { traceId } = useParams({ from: '/traces/$traceId' })
  const [filter, setFilter] = useState('')
  const q = filter.toLowerCase()
  const listed = (o: Record<string, string>) => Object.entries(o).sort(([a], [b]) => a.localeCompare(b)).filter(([k, v]) => !q || k.toLowerCase().includes(q) || v.toLowerCase().includes(q))
  const protocol = spanProtocol(span.attributes)
  const statement = statementOf(span)
  const exceptions = span.events.filter((e) => e.name === 'exception')
  const events = span.events.filter((e) => e.name !== 'exception')
  return (
    <SideSheet label="Span details" title={span.name} note={<>{span.service}{place.waits && `, waiting for ${place.name}`}</>} onClose={onClose}>
      {run && <p className="-mt-3 text-sm text-muted-foreground">The first of {compact(run.length)} like it, {duration(lasting(run))} in all.</p>}
      {exceptions.map((e, i) => (
        <div key={i} className="grid min-w-0 gap-1 rounded-lg bg-red-soft p-3.5 text-error">
          <span className="font-semibold [overflow-wrap:anywhere]">{e.attributes['exception.type'] ?? 'Exception'}</span>
          <span className="[overflow-wrap:anywhere]">{e.attributes['exception.message']}</span>
          {e.attributes['exception.stacktrace'] && <pre className="scrollbar-thin mt-1.5 max-h-56 overflow-auto font-mono text-xs leading-relaxed text-foreground">{e.attributes['exception.stacktrace']}</pre>}
        </div>
      ))}
      {statement && <pre className="scrollbar-thin max-h-48 overflow-auto rounded-lg bg-background p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{statement}</pre>}
      <Facts
        rows={[
          ['Took', <span className="font-semibold">{duration(span.duration_ms)}</span>],
          self < span.duration_ms && ['On its own', `${duration(self)}, ${Math.round((self / (span.duration_ms || 1)) * 100)}% of it`],
          ['Began', `${duration(span.offset_ms)} after the start`],
          ['Status', span.status_code === 2 ? <span className="font-medium text-error">Failed{span.status_message && `: ${span.status_message}`}</span> : span.status_code === 1 ? 'Ok' : 'Not set'],
          ['Kind', span.kind],
          protocol && ['Protocol', <>{protocol.label}{protocol.detail && <span className="text-muted-foreground"> {protocol.detail}</span>}</>],
          onPath && ['Critical path', 'The end of the trace waited for it'],
          ['Span id', <code className="font-mono text-xs">{span.span_id}</code>],
        ]}
      />
      <SheetPart title="Logs">
        {lines.length > 0 && <LogRows lines={lines.slice(0, 100)} className="scrollbar-thin -mx-3 max-h-64 overflow-x-hidden overflow-y-auto px-3" />}
        <p className="flex flex-wrap items-center gap-x-3 pt-1 text-sm text-muted-foreground">
          {lines.length === 0 && 'It wrote none.'}
          <Button asChild variant="link" size="sm"><Link to="/logs" search={{ trace_id: traceId, span_id: span.span_id }}>{lines.length ? 'Open in Logs' : 'Look in Logs'}</Link></Button>
        </p>
      </SheetPart>
      {events.length > 0 && (
        <SheetPart title="Events">
          <ul className="grid gap-1 text-sm">
            {events.map((e, i) => <li key={i} className="flex justify-between gap-3"><span className="min-w-0 truncate">{e.name}</span><span className="num shrink-0 text-muted-foreground">{clock(e.timestamp)}</span></li>)}
          </ul>
        </SheetPart>
      )}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter attributes" aria-label="Filter attributes" className="h-8 bg-background text-sm" />
        <SheetPart title="Attributes"><KeyValues entries={listed(span.attributes)} /></SheetPart>
        <SheetPart title="Where it ran"><KeyValues entries={listed(span.resource)} /></SheetPart>
      </div>
    </SideSheet>
  )
}

const LEVEL_RANK: Record<string, number> = { trace: 0, debug: 1, info: 2, unknown: 2, warn: 3, error: 4, fatal: 5 }

/** On a waterfall row: how many lines the span logged, coloured when one of them is a warning or worse. */
function LogCount({ lines }: { lines?: LogLine[] }) {
  if (!lines?.length) return null
  const worst = lines.reduce((w, l) => ((LEVEL_RANK[l.level] ?? 0) > (LEVEL_RANK[w] ?? 0) ? l.level : w), 'trace' as string)
  const rank = LEVEL_RANK[worst] ?? 0
  return (
    <span className={cn('num inline-flex shrink-0 items-center gap-1 text-xs', rank >= 4 ? 'text-error' : rank === 3 ? 'text-warn' : 'text-muted-foreground')} title={`${lines.length} log line${lines.length === 1 ? '' : 's'}, worst ${worst}`}>
      <ScrollText className="size-3.5" />
      {lines.length}
    </span>
  )
}

/** Every line the trace's spans logged, in order; each opens its span. */
function TraceLogs({ lines, spans, selectedId, onSelect }: { lines: LogLine[]; spans: TraceSpan[]; selectedId?: string; onSelect: (id: string) => void }) {
  if (lines.length === 0) return null
  const ordered = [...lines].sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.ns.localeCompare(b.ns))
  const byId = new Map(spans.map((s) => [s.span_id, s]))
  return (
    <Panel title={<>Logs in this trace <span className="num font-normal text-muted-foreground">{ordered.length === 1000 ? 'the first 1,000' : ordered.length}</span></>}>
      <LogRows
        lines={ordered.slice(0, 300)}
        chosen={(l) => !!selectedId && l.span_id === selectedId}
        aside={(l) => {
          const s = byId.get(l.span_id)
          return s && <button type="button" onClick={() => onSelect(l.span_id)} className="block max-w-full truncate text-xs text-muted-foreground hover:text-foreground hover:underline">{s.service}, {s.name}</button>
        }}
      />
    </Panel>
  )
}
