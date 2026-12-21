import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { ChevronRight, Pause, Play, ScrollText, Search, Waypoints, X } from '@/components/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Empty, ErrorBox, Loading, Segmented, ServiceName, WhereChips } from '@/components/kit'
import { SavedViews } from '@/components/saved-views'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { api, type LogFacets, type LogHistogram, type LogLine, type LogPage, type Params, useApi } from '@/lib/api'
import { clock, compact, LEVEL_COLOR } from '@/lib/format'
import { iso } from '@/lib/time'
import { formatTime } from '@/lib/display'
import { usePreferences } from '@/lib/preferences'
import { cn } from '@/lib/utils'

const LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'unknown'] as const

export function LogsPage() {
  const search = useSearch({ from: '/logs' })
  const navigate = useNavigate({ from: '/logs' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const range = useTimeRange('15m')
  const filters = {
    from: search.trace_id && !search.range && !search.from ? undefined : iso(range.from),
    to: search.trace_id && !search.range && !search.from ? undefined : iso(range.to),
    service: search.service,
    level: search.level,
    q: search.q,
    where: search.where,
    trace_id: search.trace_id,
    span_id: search.span_id,
  }
  const facets = useApi<LogFacets>('/v1/logs/facets', filters)
  const histogram = useApi<LogHistogram>(search.trace_id ? null : '/v1/logs/histogram', filters)
  const patterns = search.view === 'patterns'
  const first = useApi<LogPage>(patterns ? null : '/v1/logs', { ...filters, limit: 200 })

  // Older pages are appended below; live tail prepends what arrived after the newest line.
  const [older, setOlder] = useState<LogLine[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [newer, setNewer] = useState<LogLine[]>([])
  const key = JSON.stringify(filters)
  useEffect(() => {
    setOlder([])
    setNewer([])
    setCursor(null)
  }, [key])
  const lines = useMemo(() => [...newer, ...(first.data?.logs ?? []), ...older], [newer, first.data, older])
  const next = cursor ?? first.data?.next_before ?? null
  const newest = useRef<string | undefined>(undefined)
  newest.current = lines[0]?.ns

  useEffect(() => {
    if (!search.live) return
    const timer = setInterval(async () => {
      const page = await api<LogPage>('/v1/logs', { ...filters, from: undefined, to: undefined, after: newest.current, limit: 500 }).catch(() => null)
      if (page?.logs.length) setNewer((n) => [...page.logs, ...n].slice(0, 2000))
    }, 2000)
    return () => clearInterval(timer)
  }, [search.live, key])

  const loadOlder = async () => {
    if (!next) return
    const page = await api<LogPage>('/v1/logs', { ...filters, before: next, limit: 200 })
    setOlder((o) => [...o, ...page.logs])
    setCursor(page.next_before ?? '')
  }

  const toggle = (field: 'service' | 'level', value: string, on: boolean) => {
    const current = new Set(search[field] ?? [])
    if (on) current.add(value)
    else current.delete(value)
    set({ [field]: current.size ? [...current] : undefined })
  }

  return (
    <>
      <PageBar title="Logs">
        <SavedViews page="logs" search={search} apply={(s) => navigate({ search: s as never, replace: true })} />
        <Button
          variant={search.live ? 'default' : 'outline'}
          size="sm"
          className="h-7 gap-1.5 rounded-md text-[12px]"
          aria-pressed={!!search.live}
          onClick={() => set({ live: search.live ? undefined : true })}
        >
          {search.live ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          {search.live ? 'Live' : 'Live tail'}
        </Button>
        <TimeRangePicker fallback="15m" />
      </PageBar>
      <div className="flex min-h-[calc(100svh-48px)]">
        <aside aria-label="Filters" className="w-[232px] shrink-0 border-r bg-panel">
          <Facet title="Level">
            {LEVELS.filter((l) => facets.data?.levels.some((f) => f.value === l) || search.level?.includes(l)).map((l) => (
              <FacetRow
                key={l}
                checked={!!search.level?.includes(l)}
                onChange={(on) => toggle('level', l, on)}
                label={
                  <span className="inline-flex items-center gap-2">
                    <span className="size-2 rounded-[2px]" style={{ background: LEVEL_COLOR[l] }} />
                    {l}
                  </span>
                }
                count={facets.data?.levels.find((f) => f.value === l)?.count}
              />
            ))}
          </Facet>
          <Facet title="Service">
            {(facets.data?.services ?? []).map((s) => (
              <FacetRow key={s.value} checked={!!search.service?.includes(s.value)} onChange={(on) => toggle('service', s.value, on)} label={<ServiceName name={s.value} />} count={s.count} />
            ))}
          </Facet>
          {search.trace_id && (
            <Facet title="Trace">
              <div className="flex items-center gap-1.5">
                <Link to="/traces/$traceId" params={{ traceId: search.trace_id }} className="num truncate text-[12px] text-primary hover:underline">
                  {search.trace_id.slice(0, 16)}…
                </Link>
                <button type="button" aria-label="Clear trace filter" onClick={() => set({ trace_id: undefined, span_id: undefined })} className="text-faint hover:text-foreground">
                  <X className="size-3.5" />
                </button>
              </div>
            </Facet>
          )}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
            <Segmented
              label="Show"
              value={patterns ? 'patterns' : 'lines'}
              onChange={(v) => set({ view: v === 'patterns' ? 'patterns' : undefined, live: undefined })}
              options={[
                { value: 'lines', label: 'Lines' },
                { value: 'patterns', label: 'Patterns' },
              ]}
            />
            <SearchBox value={search.q} onCommit={(q) => set({ q })} />
            <WhereChips where={search.where ?? []} onChange={(w) => set({ where: w.length ? w : undefined })} />
          </div>
          <ErrorBox error={first.error ?? histogram.error} />
          {/* One request's handful of lines, searched across all retention, needs no histogram. */}
          {!search.trace_id && (
            <div className="border-b px-4 py-3">
              <Histogram data={histogram.data} from={range.from} to={range.to} />
            </div>
          )}
          {patterns ? (
            <Patterns filters={filters} onOpen={(q) => set({ view: undefined, q })} />
          ) : first.isLoading ? (
            <Loading rows={14} />
          ) : lines.length === 0 ? (
            <Empty icon={<ScrollText className="size-5" />} title="No logs match">
              Widen the time range or remove a filter. Logs arrive at /v1/logs on the ingestion API, over OTLP.
            </Empty>
          ) : (
            <div role="list" aria-label="Log lines" className="num text-[12px]">
              {lines.map((l) => (
                <LogRow key={l.id + l.ns} line={l} fresh={newer.includes(l)} />
              ))}
              <div className="flex items-center justify-center p-3">
                {next ? (
                  <Button variant="outline" size="sm" className="h-7 rounded-md text-[12px]" onClick={loadOlder}>
                    Load older
                  </Button>
                ) : (
                  <span className="text-[11.5px] text-faint">Start of results</span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  )
}

type Pattern = { pattern: string; count: number; share: number; level: string; services: string[]; sample: string; first: string; last: string }

/** The longest stretch of a pattern with nothing masked: what to search for to find its lines. */
const literal = (pattern: string) =>
  pattern
    .split(/<(?:n|hex|uuid|email)>|"<str>"/)
    .map((p) => p.trim())
    .reduce((a, b) => (b.length > a.length ? b : a), '')

/** Similar lines grouped, commonest first: thousands of lines read as a few dozen kinds of message. */
function Patterns({ filters, onOpen }: { filters: Params; onOpen: (q: string) => void }) {
  const { data, error, isLoading } = useApi<{ sampled: number; truncated: boolean; patterns: Pattern[] }>('/v1/logs/patterns', filters)
  if (isLoading) return <Loading rows={14} />
  if (error) return <ErrorBox error={error} />
  if (!data?.patterns.length) return <Empty icon={<ScrollText className="size-5" />} title="No logs match">Widen the time range or remove a filter.</Empty>
  return (
    <div>
      <div className="border-b px-4 py-2 text-[11.5px] text-faint">
        {data.patterns.length} patterns in {data.truncated ? `the latest ${compact(data.sampled)}` : compact(data.sampled)} lines. Masked parts (
        <Mask>{'<n>'}</Mask> numbers, <Mask>{'<hex>'}</Mask> ids) vary between lines; click a pattern to see its lines.
      </div>
      <div role="list" aria-label="Log patterns" className="text-[12px]">
        {data.patterns.map((p) => (
          <button
            type="button"
            role="listitem"
            key={p.pattern}
            onClick={() => onOpen(literal(p.pattern))}
            title={`Example: ${p.sample}`}
            className="grid w-full grid-cols-[64px_88px_52px_1fr_auto] items-center gap-3 border-b border-border/50 px-4 py-[6px] text-left hover:bg-row-hover"
          >
            <span className="num text-right">{compact(p.count)}</span>
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                <span className="block h-full" style={{ width: `${Math.max(p.share * 100, 1)}%`, background: LEVEL_COLOR[p.level] }} />
              </span>
              <span className="num w-9 text-right text-[11px] text-faint">{p.share >= 0.001 ? `${(p.share * 100).toFixed(p.share < 0.1 ? 1 : 0)}%` : '<0.1%'}</span>
            </span>
            <span className="text-[11px] font-medium uppercase" style={{ color: LEVEL_COLOR[p.level] }}>
              {p.level}
            </span>
            <span className="num min-w-0 truncate">
              {p.pattern.split(/(<(?:n|hex|uuid|email)>|"<str>")/).map((part, i) => (i % 2 ? <Mask key={i}>{part}</Mask> : part))}
            </span>
            <span className="flex shrink-0 gap-2.5 text-[11.5px]">
              {p.services.slice(0, 3).map((s) => (
                <ServiceName key={s} name={s} className="text-muted-foreground" />
              ))}
              {p.services.length > 3 && <span className="text-faint">+{p.services.length - 3}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

function Mask({ children }: { children: string }) {
  return <span className="mx-px rounded-[3px] bg-primary/12 px-0.5 text-primary">{children}</span>
}

/** The service's lines just before and after one, as its own log file would show them. */
function LogContext({ line: l }: { line: LogLine }) {
  const [shown, setShown] = useState(false)
  const at = Date.parse(l.timestamp)
  const near = { service: [l.service], from: iso(at - 3_600_000), to: iso(at + 3_600_000), limit: 10 }
  const before = useApi<LogPage>(shown ? '/v1/logs' : null, { ...near, before: l.ns })
  const after = useApi<LogPage>(shown ? '/v1/logs' : null, { ...near, after: l.ns, order: 'asc' })
  if (!shown)
    return (
      <button type="button" onClick={() => setShown(true)} className="justify-self-start text-[12px] text-primary hover:underline lg:col-span-2">
        Show the lines around this one from {l.service}
      </button>
    )
  const row = (x: LogLine, self = false) => (
    <div key={x.id + x.ns} className={cn('flex gap-3 px-2 py-[3px]', self ? 'bg-accent text-foreground' : 'text-muted-foreground')}>
      <span className="min-w-[92px] shrink-0 whitespace-nowrap text-faint">{clock(x.timestamp)}</span>
      <span className="w-12 shrink-0 font-medium uppercase" style={{ color: LEVEL_COLOR[x.level] }}>
        {x.level}
      </span>
      <span className="min-w-0 flex-1 break-all whitespace-pre-wrap">{x.body}</span>
    </div>
  )
  return (
    <div className="grid gap-1 lg:col-span-2">
      <span className="text-[11px] font-medium tracking-[0.04em] text-faint uppercase">Around this line, {l.service}</span>
      <div className="rounded-md border bg-background py-1 text-[12px]">
        {before.isLoading || after.isLoading ? (
          <span className="px-2 text-faint">Loading…</span>
        ) : (
          <>
            {[...(before.data?.logs ?? [])].reverse().map((x) => row(x))}
            {row(l, true)}
            {(after.data?.logs ?? []).map((x) => row(x))}
          </>
        )}
      </div>
    </div>
  )
}

function LogRow({ line: l, fresh }: { line: LogLine; fresh: boolean }) {
  const [open, setOpen] = useState(false)
  const wrap = usePreferences().wrap_logs
  const attrs = Object.entries(l.attributes).sort(([a], [b]) => a.localeCompare(b))
  const resource = Object.entries(l.resource).sort(([a], [b]) => a.localeCompare(b))
  return (
    <div
      role="listitem"
      // Errors stand out when scanning: a faint wash and an edge in their level's colour.
      className={cn('border-b border-l-2 border-b-border/50 border-l-transparent', (l.level === 'error' || l.level === 'fatal') && 'border-l-error/70 bg-error/[0.045]', l.level === 'warn' && 'border-l-warn/50', fresh && 'bg-accent/40')}
    >
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="log-row flex min-h-7 w-full items-start gap-3 py-[5px] pr-4 pl-[14px] text-left hover:bg-row-hover">
        <ChevronRight className={cn('mt-[3px] size-3 shrink-0 text-faint transition-transform', open && 'rotate-90')} />
        <span className="min-w-[92px] shrink-0 whitespace-nowrap text-faint">{clock(l.timestamp)}</span>
        <span className="w-12 shrink-0 font-medium uppercase" style={{ color: LEVEL_COLOR[l.level] }}>
          {l.level === 'unknown' ? (l.severity_text || '—') : l.level}
        </span>
        <span className="w-36 shrink-0 truncate font-sans text-muted-foreground">{l.service}</span>
        <span className={cn('min-w-0 flex-1 text-foreground', open || wrap ? 'break-all whitespace-pre-wrap' : 'truncate')}>{l.body}</span>
        {l.trace_id && <Waypoints className="mt-[3px] size-3 shrink-0 text-faint" aria-label="Has a trace" />}
      </button>
      {open && (
        <div className="grid gap-3 border-t border-border/50 bg-panel px-11 py-3 lg:grid-cols-2">
          <div className="flex flex-col gap-2">
            {l.trace_id && (
              <div className="flex items-center gap-2 text-[12px]">
                <span className="text-faint">trace</span>
                <Link to="/traces/$traceId" params={{ traceId: l.trace_id }} search={{ span: l.span_id || undefined }} className="text-primary hover:underline">
                  {l.trace_id}
                </Link>
              </div>
            )}
            <KeyValues title="Attributes" entries={attrs} />
          </div>
          <KeyValues title="Resource" entries={resource} />
          <LogContext line={l} />
        </div>
      )}
    </div>
  )
}

function KeyValues({ title, entries }: { title: string; entries: [string, string][] }) {
  return (
    <div>
      <div className="mb-1 font-sans text-[11px] font-medium tracking-[0.04em] text-faint uppercase">{title}</div>
      {entries.length === 0 ? (
        <span className="text-faint">none</span>
      ) : (
        <dl className="grid grid-cols-[minmax(0,40%)_1fr] gap-x-3">
          {entries.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="truncate py-0.5 text-muted-foreground" title={k}>{k}</dt>
              <dd className="py-0.5 break-all">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

/** Stacked bars of log counts per bucket, coloured by level. */
function Histogram({ data, from, to }: { data?: LogHistogram; from: number; to: number }) {
  const step = (data?.interval_seconds ?? 60) * 1000
  const columns = useMemo(() => {
    const byTime = new Map<number, Record<string, number>>()
    for (const b of data?.buckets ?? []) {
      const t = Date.parse(b.time)
      byTime.set(t, { ...(byTime.get(t) ?? {}), [b.level]: b.count })
    }
    const out: { t: number; counts: Record<string, number>; total: number }[] = []
    // From the first whole bucket: one the range starts part-way into holds only part of its time and reads low.
    for (let t = Math.ceil(from / step) * step; t < to; t += step) {
      const counts = byTime.get(t) ?? {}
      out.push({ t, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) })
    }
    return out
  }, [data, from, to, step])
  const max = Math.max(1, ...columns.map((c) => c.total))
  const total = columns.reduce((n, c) => n + c.total, 0)
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between text-[11.5px]">
        <span className="text-muted-foreground"><span className="num text-foreground">{compact(total)}</span> logs</span>
        <span className="num text-faint">per {step >= 3_600_000 ? `${step / 3_600_000}h` : `${step / 60_000}m`}</span>
      </div>
      <div className="flex h-16 items-end gap-px" role="img" aria-label={`${total} logs over the range`}>
        {columns.map((c) => (
          <div
            key={c.t}
            title={`${formatTime(c.t, { dateStyle: 'medium', timeStyle: 'medium' })} — ${c.total} logs${c.t + step > to ? ' so far (still filling)' : ''}${Object.entries(c.counts).map(([l, n]) => `\n${l}: ${n}`).join('')}`}
            // The bucket still filling is drawn faint: what it holds so far, not a drop.
            className={cn('flex min-w-0 flex-1 flex-col-reverse overflow-hidden rounded-t-[2px] hover:opacity-80', c.t + step > to && 'opacity-45')}
            style={{ height: `${(c.total / max) * 100}%` }}
          >
            {LEVELS.slice().reverse().map((l) =>
              c.counts[l] ? <div key={l} style={{ height: `${(c.counts[l]! / c.total) * 100}%`, background: LEVEL_COLOR[l] }} /> : null,
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function Facet({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b px-3 py-3">
      <div className="mb-2 text-[11px] font-medium tracking-[0.04em] text-faint uppercase">{title}</div>
      {children}
    </div>
  )
}

function FacetRow({ checked, onChange, label, count }: { checked: boolean; onChange: (on: boolean) => void; label: React.ReactNode; count?: number }) {
  return (
    <label className="flex h-7 cursor-pointer items-center gap-2 rounded-[3px] px-1 text-[12.5px] hover:bg-row-hover">
      <Checkbox checked={checked} onCheckedChange={(on) => onChange(!!on)} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && <span className="num text-[11px] text-faint">{compact(count)}</span>}
    </label>
  )
}

function SearchBox({ value, onCommit }: { value?: string; onCommit: (v: string | undefined) => void }) {
  const [draft, setDraft] = useState(value ?? '')
  useEffect(() => setDraft(value ?? ''), [value])
  return (
    <form
      className="relative min-w-[280px] flex-1"
      onSubmit={(e) => {
        e.preventDefault()
        onCommit(draft.trim() || undefined)
      }}
    >
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
      <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Search messages, then press Enter" aria-label="Search log messages" className="num h-8 rounded-md pl-8 text-[12.5px]" />
    </form>
  )
}
