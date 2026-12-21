import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { ProfileLinks, ReplayLink } from '@/components/replay-links'
import { AlertTriangle, ArrowLeft, Bug, ChevronDown, ChevronRight, Copy, Route, ScrollText, X } from '@/components/icons'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Empty, ErrorBox, Loading, Segmented, ServiceName, serviceColor } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ApiError, type LogLine, type LogPage, type Trace, type TraceSpan, useApi } from '@/lib/api'
import { clock, duration, LEVEL_COLOR } from '@/lib/format'
import { criticalPath, selfTimes, timeByService } from '@/lib/trace-analysis'
import { ProtocolBadge } from '@/components/protocol-badge'
import { spanProtocol } from '@/lib/protocol'
import { cn } from '@/lib/utils'

type Row = { span: TraceSpan; depth: number; children: number }

/** Depth-first order of the span tree; spans whose parent is missing are treated as roots. */
function flatten(spans: TraceSpan[], collapsed: Set<string>): Row[] {
  const byId = new Set(spans.map((s) => s.span_id))
  const children = new Map<string, TraceSpan[]>()
  for (const s of spans) {
    const parent = s.parent_span_id && byId.has(s.parent_span_id) ? s.parent_span_id : ''
    children.set(parent, [...(children.get(parent) ?? []), s])
  }
  const out: Row[] = []
  const walk = (parent: string, depth: number) => {
    for (const s of (children.get(parent) ?? []).sort((a, b) => a.offset_ms - b.offset_ms)) {
      const kids = children.get(s.span_id)?.length ?? 0
      out.push({ span: s, depth, children: kids })
      if (!collapsed.has(s.span_id)) walk(s.span_id, depth + 1)
    }
  }
  walk('', 0)
  return out
}

export function TracePage() {
  const { traceId } = useParams({ from: '/traces/$traceId' })
  const { span: selectedId } = useSearch({ from: '/traces/$traceId' })
  const navigate = useNavigate({ from: '/traces/$traceId' })
  const { data, error, isLoading } = useApi<Trace>(`/v1/traces/${traceId}`)
  const missing = error instanceof ApiError && error.status === 404
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [onlyPath, setOnlyPath] = useState(false)
  const [view, setView] = useState<'waterfall' | 'flame'>('waterfall')
  const [query, setQuery] = useState('')
  const everything = useMemo(() => (data ? flatten(data.spans, new Set()) : []), [data])
  const analysis = useMemo(() => (data ? { self: selfTimes(data.spans), path: criticalPath(data.spans), services: timeByService(data.spans) } : null), [data])
  const rows = useMemo(() => (data ? flatten(data.spans, collapsed) : []), [data, collapsed])
  const selected = data?.spans.find((s) => s.span_id === selectedId) ?? null
  const select = (id: string | undefined) => navigate({ search: { span: id }, replace: true })
  const total = data?.duration_ms || 1
  const errors = data?.spans.filter((s) => s.status_code === 2).length ?? 0
  const ticks = [0, 0.25, 0.5, 0.75, 1]
  // The trace's logs, read once: counted on each span's row, listed under the waterfall and in the span panel.
  const logs = useApi<LogPage>(`/v1/logs`, { trace_id: traceId, limit: 1000 })
  const logsBySpan = useMemo(() => {
    const m = new Map<string, LogLine[]>()
    for (const l of logs.data?.logs ?? []) m.set(l.span_id, [...(m.get(l.span_id) ?? []), l])
    return m
  }, [logs.data])
  // Spans whose name, service or id holds the search text; everything else is dimmed in both views.
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q || !data) return undefined
    return new Set(data.spans.filter((s) => `${s.name} ${s.service} ${s.span_id}`.toLowerCase().includes(q)).map((s) => s.span_id))
  }, [data, query])
  const spanName = useMemo(() => new Map((data?.spans ?? []).map((s) => [s.span_id, s])), [data])

  return (
    <>
      <PageBar
        back={
          <Link to="/traces" aria-label="All traces" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={
          <span className="flex items-center gap-2">
            Trace <span className="num text-muted-foreground">{traceId}</span>
            <button
              type="button"
              aria-label="Copy trace id"
              className="text-faint hover:text-foreground"
              onClick={async () => {
                await navigator.clipboard.writeText(traceId)
                toast.success('Trace id copied')
              }}
            >
              <Copy className="size-3.5" />
            </button>
          </span>
        }
      >
        <ReplayLink traceId={traceId} />
        <ProfileLinks traceId={traceId} />
        <Link to="/logs" search={{ trace_id: traceId }} className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] hover:bg-secondary">
          <ScrollText className="size-3.5" /> Logs
        </Link>
        {errors > 0 && (
          // All retention: the trace may be older than the exceptions page's default day.
          <Link to="/exceptions" search={{ trace_id: traceId, status: 'all', range: '7d' }} className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] hover:bg-secondary">
            <Bug className="size-3.5" /> Exceptions
          </Link>
        )}
      </PageBar>
      {!missing && (
        <div className="px-4 pt-3 empty:hidden">
          <ErrorBox error={error} />
        </div>
      )}
      {isLoading ? (
        <Loading rows={12} />
      ) : !data ? (
        <Empty icon={<Route className="size-5" />} title={missing ? 'No trace with this id' : 'This trace could not be loaded'}>
          {missing && <p>Traces are kept for 15 days, and a trace only shows once its spans arrive: a few seconds after the request ends.</p>}
          <Link to="/traces" className="mt-3 inline-flex h-7 items-center rounded-md border px-2.5 text-[12px] text-foreground hover:bg-secondary">
            Search traces
          </Link>
        </Empty>
      ) : (
        <div className="flex min-h-[calc(100svh-48px)]">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b px-4 py-2.5 text-[12px]">
              <Meta label="Started" value={clock(data.start)} />
              <Meta label="Duration" value={duration(data.duration_ms)} />
              <Meta label="Spans" value={String(data.spans.length)} />
              <Meta label="Errors" value={String(errors)} tone={errors ? 'error' : undefined} />
              <span className="ml-auto flex items-center gap-2">
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find spans" aria-label="Find spans by name, service or id" className="h-6 w-44 text-[12px]" />
                {matches && <span className="num text-[11px] text-muted-foreground">{matches.size} of {data.spans.length}</span>}
              </span>
              <span>
                <Segmented
                  label="View"
                  value={view}
                  onChange={setView}
                  options={[
                    { value: 'waterfall', label: 'Waterfall' },
                    { value: 'flame', label: 'Flame graph' },
                  ]}
                />
              </span>
              <button
                type="button"
                aria-pressed={onlyPath}
                onClick={() => setOnlyPath(!onlyPath)}
                title="The spans the trace's end waited on: speeding up anything else does not make it faster"
                className={cn('inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-[11.5px] hover:bg-secondary', onlyPath && 'border-primary/50 bg-primary/10 text-primary')}
              >
                <Route className="size-3.5" /> Critical path
              </button>
            </div>
            {analysis && <TimeByService services={analysis.services} total={analysis.services.reduce((n, s) => n + s.ms, 0)} />}

            {view === 'flame' ? (
              <Flame rows={everything} total={total} selectedId={selectedId} path={onlyPath ? analysis?.path : undefined} matches={matches} onSelect={select} />
            ) : (
            <div role="tree" aria-label="Spans" className="min-w-0 flex-1">
              <div className="sticky top-12 z-10 grid h-7 grid-cols-[minmax(260px,36%)_1fr] border-b bg-background text-[11px] text-faint">
                <div className="flex items-center px-3">Span</div>
                <div className="relative mr-4">
                  {ticks.map((t) => (
                    <span key={t} className="num absolute top-1/2 -translate-y-1/2" style={{ left: `calc(${t * 100}% - ${t === 1 ? 48 : 0}px)`, paddingLeft: 4 }}>
                      {duration(total * t)}
                    </span>
                  ))}
                </div>
              </div>
              {rows.map(({ span: s, depth, children }) => {
                const isSelected = s.span_id === selectedId
                const onPath = analysis?.path.has(s.span_id) ?? false
                const failed = s.status_code === 2
                const left = (s.offset_ms / total) * 100
                const width = Math.max((s.duration_ms / total) * 100, 0.15)
                return (
                  <div
                    key={s.span_id}
                    role="treeitem"
                    aria-selected={isSelected}
                    aria-expanded={children ? !collapsed.has(s.span_id) : undefined}
                    tabIndex={0}
                    onClick={() => select(isSelected ? undefined : s.span_id)}
                    onKeyDown={(e) => e.key === 'Enter' && select(s.span_id)}
                    className={cn('group grid h-[26px] cursor-pointer grid-cols-[minmax(260px,36%)_1fr] border-b border-border/40 text-[12px] outline-none hover:bg-row-hover focus-visible:bg-row-hover', isSelected && 'bg-accent hover:bg-accent')}
                  >
                    <div className="flex min-w-0 items-center gap-1 pr-2" style={{ paddingLeft: 8 + depth * 14 }}>
                      {children ? (
                        <button
                          type="button"
                          aria-label={collapsed.has(s.span_id) ? 'Expand' : 'Collapse'}
                          onClick={(e) => {
                            e.stopPropagation()
                            const next = new Set(collapsed)
                            if (next.has(s.span_id)) next.delete(s.span_id)
                            else next.add(s.span_id)
                            setCollapsed(next)
                          }}
                          className="grid size-4 shrink-0 place-items-center rounded-[2px] text-faint hover:bg-secondary hover:text-foreground"
                        >
                          {collapsed.has(s.span_id) ? <ChevronRight className="size-3" /> : <ChevronDown className="size-3" />}
                        </button>
                      ) : (
                        <span className="w-4 shrink-0" />
                      )}
                      <span className="h-3 w-[3px] shrink-0 rounded-full" style={{ background: serviceColor(s.service) }} />
                      <span className="truncate text-muted-foreground">{s.service}</span>
                      <span className={cn('num truncate text-foreground', ((onlyPath && !onPath) || (matches && !matches.has(s.span_id))) && 'text-faint', matches?.has(s.span_id) && 'font-medium')}>{s.name}</span>
                      {failed && <AlertTriangle className="size-3 shrink-0 text-error" />}
                      {(() => {
                        const p = spanProtocol(s.attributes)
                        return p && p.protocol !== 'http' ? <ProtocolBadge {...p} /> : null
                      })()}
                      <LogCount lines={logsBySpan.get(s.span_id)} />
                      {children > 0 && collapsed.has(s.span_id) && <span className="num shrink-0 text-[10.5px] text-faint">+{children}</span>}
                    </div>
                    {/* Inset from the edge like the axis above, so a span the length of the trace ends where the axis does. */}
                    <div className="relative mr-4 border-l border-border/40">
                      {ticks.slice(1, -1).map((t) => (
                        <span key={t} className="absolute inset-y-0 w-px bg-grid" style={{ left: `${t * 100}%` }} />
                      ))}
                      <span
                        className={cn('absolute top-[8px] h-[10px] rounded-[2px] transition-opacity', failed && 'ring-1 ring-error', ((onlyPath && !onPath) || (matches && !matches.has(s.span_id))) && 'opacity-20', onlyPath && onPath && 'ring-1 ring-foreground/70')}
                        style={{ left: `${left}%`, width: `${width}%`, minWidth: 2, background: failed ? 'var(--error)' : serviceColor(s.service) }}
                      />
                      <span
                        className="num absolute top-1/2 -translate-y-1/2 text-[11px] whitespace-nowrap text-muted-foreground"
                        style={left + width > 82 ? { right: `${100 - left + 0.5}%` } : { left: `calc(${left + width}% + 6px)` }}
                      >
                        {duration(s.duration_ms)}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
            )}
            <TraceLogs lines={logs.data?.logs ?? []} loading={logs.isLoading} spans={spanName} selectedId={selectedId} onSelect={select} />
          </div>
          {selected && <SpanPanel span={selected} self={analysis?.self.get(selected.span_id) ?? 0} onPath={analysis?.path.has(selected.span_id) ?? false} lines={logsBySpan.get(selected.span_id) ?? []} onClose={() => select(undefined)} />}
        </div>
      )}
    </>
  )
}

/**
 * The trace as a flame graph: each span a bar under its parent, as wide as it ran, so the shape of the
 * whole request shows at once. Colour is the service; failed spans are red. Double-click a span to zoom
 * the axis to it; its ancestors stay on top, cut to the window.
 */
function Flame({ rows, total, selectedId, path, matches, onSelect }: { rows: Row[]; total: number; selectedId?: string; path?: Set<string>; matches?: Set<string>; onSelect: (id: string | undefined) => void }) {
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
  return (
    <div className="mx-4 my-3 grid gap-1.5">
      <div className="flex min-h-6 flex-wrap items-center gap-1 text-[11.5px] text-muted-foreground">
        <button type="button" onClick={() => setZoomId(undefined)} className={cn('rounded px-1.5 py-0.5 hover:bg-secondary', !zoomed && 'text-foreground')}>
          Whole trace
        </button>
        {trail.map((s) => (
          <span key={s.span_id} className="flex min-w-0 items-center gap-1">
            <ChevronRight className="size-3 text-faint" />
            <button type="button" onClick={() => setZoomId(s.span_id)} className={cn('num max-w-[28ch] truncate rounded px-1.5 py-0.5 hover:bg-secondary', s === zoomed && 'text-foreground')}>
              {s.name}
            </button>
          </span>
        ))}
        <span className="ml-auto text-faint">{zoomed ? `${duration(width)} window` : 'Double-click a span to zoom in'}</span>
      </div>
      <div className="relative h-5 text-[10.5px] text-faint">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <span key={t} className="num absolute" style={t === 1 ? { right: 0 } : { left: `${t * 100}%` }}>
            {duration(from + width * t)}
          </span>
        ))}
      </div>
      <div className="relative rounded-md border bg-panel" style={{ height: depth * 22 + 8 }} role="list" aria-label="Spans as a flame graph">
        {visible.map(({ span: s }) => {
          const d = lanes.get(s.span_id) ?? 0
          const start = Math.max(s.offset_ms, from)
          const end = Math.min(s.offset_ms + s.duration_ms, to)
          const left = ((start - from) / width) * 100
          const w = Math.max(((end - start) / width) * 100, 0.2)
          const failed = s.status_code === 2
          const dim = (path && !path.has(s.span_id)) || (matches && !matches.has(s.span_id))
          return (
            <button
              type="button"
              role="listitem"
              key={s.span_id}
              onClick={() => onSelect(s.span_id === selectedId ? undefined : s.span_id)}
              onDoubleClick={() => setZoomId(s.span_id === zoomId ? zoomed?.parent_span_id || undefined : s.span_id)}
              title={`${s.service} ${s.name}: ${duration(s.duration_ms)}`}
              className={cn(
                'absolute flex h-5 items-center overflow-hidden rounded-[2px] px-1 text-left text-[11px] whitespace-nowrap text-white/90 hover:brightness-125',
                s.span_id === selectedId && 'ring-2 ring-foreground',
                matches?.has(s.span_id) && 'ring-1 ring-foreground/70',
                dim && 'opacity-25',
              )}
              style={{ top: 4 + d * 22, left: `${left}%`, width: `${w}%`, background: failed ? 'var(--error)' : serviceColor(s.service) }}
            >
              {w > 6 && (
                <span className="num truncate">
                  {s.name} <span className="opacity-70">{duration(s.duration_ms)}</span>
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function Meta({ label, value, tone }: { label: string; value: string; tone?: 'error' }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="text-faint">{label}</span>
      <span className={cn('num', tone === 'error' && 'text-error')}>{value}</span>
    </span>
  )
}

/** Self time per service as one bar: where the trace's time was actually spent, not just waited. */
function TimeByService({ services, total }: { services: { service: string; ms: number }[]; total: number }) {
  if (!total) return null
  return (
    <div className="grid gap-1.5 border-b px-4 py-2.5">
      <div className="flex h-2 overflow-hidden rounded-full bg-secondary" role="img" aria-label="Time spent by service">
        {services.map((s) => (
          <span key={s.service} className="h-full" style={{ width: `${(s.ms / total) * 100}%`, background: serviceColor(s.service) }} title={`${s.service}: ${duration(s.ms)}`} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px]">
        <span className="text-faint">Time spent</span>
        {services.map((s) => (
          <span key={s.service} className="flex items-baseline gap-1.5">
            <ServiceName name={s.service} className="text-muted-foreground" />
            <span className="num">{Math.round((s.ms / total) * 100)}%</span>
            <span className="num text-faint">{duration(s.ms)}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

function SpanPanel({ span, self, onPath, lines, onClose }: { span: TraceSpan; self: number; onPath: boolean; lines: LogLine[]; onClose: () => void }) {
  const [filter, setFilter] = useState('')
  const match = ([k, v]: [string, string]) => !filter || k.toLowerCase().includes(filter.toLowerCase()) || v.toLowerCase().includes(filter.toLowerCase())
  const attributes = Object.entries(span.attributes).sort(([a], [b]) => a.localeCompare(b)).filter(match)
  const resource = Object.entries(span.resource).sort(([a], [b]) => a.localeCompare(b)).filter(match)
  return (
    <aside aria-label="Span details" className="scrollbar-thin sticky top-12 h-[calc(100svh-48px)] w-[420px] shrink-0 overflow-y-auto border-l bg-panel">
      <div className="flex items-start gap-2 border-b p-3">
        <div className="min-w-0 flex-1">
          <div className="num truncate text-[13px] font-medium" title={span.name}>
            {span.name}
          </div>
          <ServiceName name={span.service} className="mt-1 text-[12px] text-muted-foreground" />
        </div>
        <Button variant="ghost" size="icon" className="size-7" aria-label="Close span details" onClick={onClose}>
          <X className="size-4" />
        </Button>
      </div>
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-1.5 border-b p-3 text-[12px]">
        <dt className="text-faint">Duration</dt>
        <dd className="num">{duration(span.duration_ms)}</dd>
        <dt className="text-faint">Self time</dt>
        <dd className="num">
          {duration(self)}
          <span className="ml-1.5 text-faint">{span.duration_ms ? `${Math.round((self / span.duration_ms) * 100)}% of the span` : ''}</span>
          {onPath && <span className="ml-1.5 rounded-[3px] bg-primary/15 px-1 text-[10.5px] text-primary">critical path</span>}
        </dd>
        <dt className="text-faint">Starts at</dt>
        <dd className="num">+{duration(span.offset_ms)}</dd>
        <dt className="text-faint">Kind</dt>
        <dd>{span.kind}</dd>
        {(() => {
          const p = spanProtocol(span.attributes)
          return (
            p && (
              <>
                <dt className="text-faint">Protocol</dt>
                <dd className="flex min-w-0 items-center gap-1.5">
                  <ProtocolBadge {...p} />
                  {p.detail && <span className="num truncate text-muted-foreground">{p.detail}</span>}
                </dd>
              </>
            )
          )
        })()}
        <dt className="text-faint">Status</dt>
        <dd className={cn(span.status_code === 2 ? 'text-error' : 'text-muted-foreground')}>
          {span.status_code === 2 ? 'Error' : span.status_code === 1 ? 'Ok' : 'Unset'}
          {span.status_message && <span className="mt-0.5 block text-muted-foreground">{span.status_message}</span>}
        </dd>
        <dt className="text-faint">Span id</dt>
        <dd className="num text-muted-foreground">{span.span_id}</dd>
      </dl>
      <div className="border-b px-3 py-2">
        <SpanLogs span={span} lines={lines} />
      </div>
      {span.events.length > 0 && (
        <section className="border-b p-3">
          <h3 className="mb-2 text-[11px] font-medium tracking-[0.04em] text-faint uppercase">Events</h3>
          <div className="flex flex-col gap-2">
            {span.events.map((e, i) =>
              e.name === 'exception' ? (
                <div key={i} className="rounded-md border border-error/30 bg-error/6 p-2.5">
                  <div className="num text-[12px] font-medium text-error">{e.attributes['exception.type'] ?? 'Exception'}</div>
                  <div className="mt-0.5 text-[12px]">{e.attributes['exception.message']}</div>
                  {e.attributes['exception.stacktrace'] && (
                    <pre className="scrollbar-thin num mt-2 max-h-56 overflow-auto rounded-[3px] bg-background/60 p-2 text-[11px] leading-relaxed whitespace-pre text-muted-foreground">
                      {e.attributes['exception.stacktrace']}
                    </pre>
                  )}
                </div>
              ) : (
                <div key={i} className="text-[12px]">
                  <span className="num">{e.name}</span>
                  <span className="ml-2 text-faint">{clock(e.timestamp)}</span>
                </div>
              ),
            )}
          </div>
        </section>
      )}
      <div className="p-3 pb-0">
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter attributes" aria-label="Filter attributes" className="h-7 rounded-md text-[12px]" />
      </div>
      <KeyValues title="Attributes" entries={attributes} />
      <KeyValues title="Resource" entries={resource} />
    </aside>
  )
}

const LEVEL_RANK: Record<string, number> = { trace: 0, debug: 1, info: 2, unknown: 2, warn: 3, error: 4, fatal: 5 }
const worst = (lines: LogLine[]) => lines.reduce((w, l) => ((LEVEL_RANK[l.level] ?? 0) > (LEVEL_RANK[w] ?? 0) ? l.level : w), 'trace' as string)

/** On a waterfall row: how many lines the span logged, coloured by the worst of them. */
function LogCount({ lines }: { lines?: LogLine[] }) {
  if (!lines?.length) return null
  const level = worst(lines)
  return (
    <span className="num inline-flex shrink-0 items-center gap-0.5 text-[10.5px]" style={{ color: LEVEL_COLOR[level] ?? 'var(--faint)' }} title={`${lines.length} log line${lines.length === 1 ? '' : 's'}, worst ${level}`}>
      <ScrollText className="size-3" />
      {lines.length}
    </span>
  )
}

function LogRowCompact({ l, span, onSelect, highlight }: { l: LogLine; span?: TraceSpan; onSelect?: () => void; highlight?: boolean }) {
  return (
    <li className={cn('grid grid-cols-[84px_44px_minmax(0,1fr)] items-baseline gap-2 border-b border-border/40 px-3 py-1 text-[11.5px] last:border-0', highlight && 'bg-accent/60')}>
      <span className="num text-faint">{clock(l.timestamp).slice(-12)}</span>
      <span className="num font-medium uppercase" style={{ color: LEVEL_COLOR[l.level] }}>{l.level === 'unknown' ? l.severity_text || '–' : l.level}</span>
      <span className="min-w-0">
        <span className="num block break-words text-foreground">{l.body}</span>
        {span && (
          <button type="button" onClick={onSelect} className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate text-[11px] text-faint hover:text-primary">
            <span className="size-1.5 shrink-0 rounded-full" style={{ background: serviceColor(span.service) }} />
            {span.service} · {span.name}
          </button>
        )}
      </span>
    </li>
  )
}

/** A span's own log lines, in the panel: what the code said while this span ran. */
function SpanLogs({ span, lines }: { span: TraceSpan; lines: LogLine[] }) {
  const { traceId } = useParams({ from: '/traces/$traceId' })
  return (
    <div className="grid gap-2">
      <Link to="/logs" search={{ trace_id: traceId, span_id: span.span_id }} className="inline-flex items-center gap-1.5 text-[12px] text-primary hover:underline">
        <ScrollText className="size-3.5" />
        {lines.length === 0 ? 'No logs for this span' : `${lines.length === 1000 ? '1000+' : lines.length} log line${lines.length === 1 ? '' : 's'} · open in Logs`}
      </Link>
      {lines.length > 0 && (
        <ul className="scrollbar-thin -mx-3 max-h-64 overflow-y-auto border-y border-border/40 bg-background/40">
          {lines.slice(0, 100).map((l) => <LogRowCompact key={l.id} l={l} />)}
        </ul>
      )}
    </div>
  )
}

/** Every line the trace's spans logged, in order; each opens its span. */
function TraceLogs({ lines, loading, spans, selectedId, onSelect }: { lines: LogLine[]; loading: boolean; spans: Map<string, TraceSpan>; selectedId?: string; onSelect: (id: string) => void }) {
  if (loading || lines.length === 0) return null
  const ordered = [...lines].sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.ns.localeCompare(b.ns))
  const counts = ordered.reduce<Record<string, number>>((m, l) => ({ ...m, [l.level]: (m[l.level] ?? 0) + 1 }), {})
  return (
    <section aria-label="Logs in this trace" className="border-t">
      <h2 className="flex items-center gap-2 px-4 py-2.5 text-[12.5px] font-medium">
        <ScrollText className="size-3.5 text-faint" /> Logs in this trace
        <span className="num text-[11px] font-normal text-faint">{ordered.length === 1000 ? '1000+' : ordered.length}</span>
        <span className="ml-2 flex gap-2 text-[11px] font-normal">
          {Object.entries(counts).map(([level, n]) => <span key={level} className="num" style={{ color: LEVEL_COLOR[level] }}>{level} {n}</span>)}
        </span>
      </h2>
      <ul>
        {ordered.slice(0, 300).map((l) => (
          <LogRowCompact key={l.id} l={l} span={spans.get(l.span_id)} onSelect={() => onSelect(l.span_id)} highlight={l.span_id === selectedId} />
        ))}
      </ul>
    </section>
  )
}

function KeyValues({ title, entries }: { title: string; entries: [string, string][] }) {
  return (
    <section className="p-3">
      <h3 className="mb-2 text-[11px] font-medium tracking-[0.04em] text-faint uppercase">
        {title} <span className="num">{entries.length}</span>
      </h3>
      {entries.length === 0 ? (
        <p className="text-[12px] text-faint">None</p>
      ) : (
        <dl className="grid grid-cols-[minmax(0,42%)_1fr] text-[12px]">
          {entries.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="num truncate border-b border-border/50 py-1 pr-2 text-muted-foreground" title={k}>
                {k}
              </dt>
              <dd className="num border-b border-border/50 py-1 break-all">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}
