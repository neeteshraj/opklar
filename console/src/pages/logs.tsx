import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { TimeSeries } from '@/components/chart'
import { FilterBar, FilterMenu, FilterPill, SearchBox } from '@/components/filters'
import { Filter, Play, ScrollText, Waypoints } from '@/components/icons'
import { ChartSkeleton, Chip, CopyButton, DataTable, Empty, ErrorBox, Lamp, Level, Loading, Meter, Once, Segmented, State, WhereChips } from '@/components/kit'
import { LogRows } from '@/components/log-rows'
import { useDeployMarkers } from '@/components/metric-chart'
import { SavedViews } from '@/components/saved-views'
import { PageBar } from '@/components/shell'
import { Beside, KeyValues, SheetPart, SideSheet } from '@/components/side-sheet'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { api, type LogFacets, type LogHistogram, type LogLine, type LogPage, type Params, useApi } from '@/lib/api'
import { formatTime, hourOf } from '@/lib/display'
import { ago, clock, compact, percent } from '@/lib/format'
import { usePreferences } from '@/lib/preferences'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

/** The levels from worst to least, as people say them. */
const LEVELS = { fatal: 'Fatal', error: 'Error', warn: 'Warning', info: 'Info', debug: 'Debug', trace: 'Trace', unknown: 'Without a level' } as const
const isBad = (level: string) => level === 'error' || level === 'fatal'

export function LogsPage() {
  const search = useSearch({ from: '/logs' })
  const navigate = useNavigate({ from: '/logs' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const range = useTimeRange('15m')
  // The lines of one trace are looked for in everything that is kept, unless a range is asked for.
  const anywhere = !!search.trace_id && !search.range && !search.from
  const filters = {
    from: anywhere ? undefined : iso(range.from),
    to: anywhere ? undefined : iso(range.to),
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
  const [chosen, setChosen] = useState<LogLine>()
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

  const all = histogram.data?.buckets.reduce((n, b) => n + b.count, 0) ?? 0
  const bad = histogram.data?.buckets.reduce((n, b) => n + (isBad(b.level) ? b.count : 0), 0) ?? 0
  const where = search.where ?? []
  const only = (k: string, v: string) => !where.includes(`${k}:${v}`) && set({ where: [...where, `${k}:${v}`] })

  return (
    <>
      <PageBar
        title="Logs"
        state={!!all && (search.level ? `${compact(all)} ${all === 1 ? 'line' : 'lines'}` : bad ? <State tone="red">{compact(bad)} {bad === 1 ? 'error' : 'errors'} in {compact(all)} lines</State> : <State tone="green">{compact(all)} lines, no errors</State>)}
      >
        <SavedViews page="logs" search={search} apply={(s) => navigate({ search: s as never, replace: true })} />
        <Button variant="outline" size="sm" aria-pressed={!!search.live} onClick={() => set({ live: search.live ? undefined : true })}>
          {search.live ? <Lamp tone="green" className="animate-pulse motion-reduce:animate-none" /> : <Play className="text-muted-foreground" />}
          {search.live ? 'Live' : 'Follow'}
        </Button>
        <TimeRangePicker fallback="15m" />
      </PageBar>
      <Beside className="gap-7" sheet={chosen && !patterns && <LineSheet key={chosen.id + chosen.ns} line={chosen} onOnly={only} onClose={() => setChosen(undefined)} />}>
        <FilterBar>
          <SearchBox value={search.q} onCommit={(q) => set({ q })} placeholder="Search messages" label="Search log messages" className="w-64" />
          <FilterMenu
            label="Level"
            value={search.level}
            onChange={(v) => set({ level: v as typeof search.level })}
            options={Object.entries(LEVELS).flatMap(([value, label]) => {
              const found = facets.data?.levels.find((f) => f.value === value)
              return found ? [{ value, label, count: found.count }] : []
            })}
          />
          <FilterMenu label="Service" value={search.service} onChange={(service) => set({ service })} options={facets.data?.services} />
          <FilterPill label="Attribute" on={where.length > 0 && where.join(', ')} onClear={() => set({ where: undefined })} className="w-80 p-3">
            <p className="pb-2.5 text-sm text-pretty text-muted-foreground">Only lines that carry it, like <code>k8s.node.name:node-a</code></p>
            <WhereChips where={where} onChange={(w) => set({ where: w.length ? w : undefined })} />
          </FilterPill>
          {search.trace_id && (
            <Chip label="Clear the trace" onRemove={() => set({ trace_id: undefined, span_id: undefined })}>
              Trace <Link to="/traces/$traceId" params={{ traceId: search.trace_id }} className="font-mono text-xs underline decoration-faint underline-offset-3 hover:decoration-current">{search.trace_id.slice(0, 12)}</Link>
            </Chip>
          )}
          <div className="sm:ml-auto">
            <Segmented label="Show" value={patterns ? 'patterns' : 'lines'} onChange={(v) => set({ view: v === 'patterns' ? 'patterns' : undefined, live: undefined })} options={[{ value: 'lines', label: 'Lines' }, { value: 'patterns', label: 'Patterns' }]} />
          </div>
        </FilterBar>
        <ErrorBox error={first.error ?? histogram.error} />
        {/* One request's handful of lines needs no picture of when they came. */}
        {!search.trace_id && !histogram.error && <Volume data={histogram.data} range={range} services={search.service} />}
        {patterns ? (
          <Patterns filters={filters} onOpen={(q) => set({ view: undefined, q })} />
        ) : first.isLoading ? (
          <Loading rows={14} />
        ) : !first.data ? null : lines.length === 0 ? (
          <Empty icon={<ScrollText />} title="No lines match">Widen the time range or take a filter off. Logs come in over OTLP, at /v1/logs on the ingestion API.</Empty>
        ) : (
          <div role="list" aria-label="Log lines" onKeyDown={walk}>
            {lines.map((l) => <Line key={l.id + l.ns} line={l} chosen={chosen?.id === l.id && chosen.ns === l.ns} onChoose={setChosen} fresh={newer.includes(l)} />)}
            <div className="grid justify-items-center pt-5">
              {next ? <Button variant="outline" size="sm" onClick={loadOlder}>Load older lines</Button> : <p className="text-sm text-muted-foreground">Nothing older in this range</p>}
            </div>
          </div>
        )}
      </Beside>
    </>
  )
}

/** The arrow keys go from line to line; with one open, the next opens in its place. */
function walk(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const from = (e.target as HTMLElement).closest('[role=listitem]')
  const to = (e.key === 'ArrowDown' ? from?.nextElementSibling : from?.previousElementSibling)?.querySelector('button')
  if (!to) return
  e.preventDefault()
  to.focus()
  if (from?.querySelector('[aria-expanded=true]')) to.click()
}

/** One line: when, how bad, who wrote it, and what. Memoized: a live page holds a few thousand of them. */
const Line = memo(function Line({ line: l, chosen, onChoose, fresh }: { line: LogLine; chosen: boolean; onChoose: (l: LogLine | undefined) => void; fresh: boolean }) {
  const wrap = usePreferences().wrap_logs
  return (
    <div role="listitem" className={cn(fresh && 'animate-in duration-500 fade-in-0')}>
      <button
        type="button"
        aria-expanded={chosen}
        onClick={() => onChoose(chosen ? undefined : l)}
        className={cn('log-row -mx-3 grid min-h-8 w-[calc(100%+1.5rem)] grid-cols-[auto_2.75rem_minmax(0,1fr)_1rem] items-baseline gap-x-3 rounded-lg px-3 py-1.5 text-left text-sm hover:bg-row-hover @3xl:grid-cols-[auto_2.75rem_7rem_minmax(0,1fr)_1rem]', chosen && 'bg-fill hover:bg-fill')}
      >
        <time dateTime={l.timestamp} className="num text-xs text-muted-foreground">{clock(l.timestamp)}</time>
        <Level level={l.level}>{l.level === 'unknown' ? l.severity_text || '–' : undefined}</Level>
        <span className="truncate text-muted-foreground">{l.service}</span>
        {/* On a narrow page the message has a line of its own. */}
        <code className={cn('min-w-0 font-mono text-xs leading-5 @max-3xl:order-last @max-3xl:col-span-full', wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'truncate @max-3xl:line-clamp-2 @max-3xl:whitespace-normal')}>{l.body}</code>
        {l.trace_id ? <Waypoints className="size-3.5 self-center text-muted-foreground" aria-label="Has a trace" /> : <span />}
      </button>
    </div>
  )
})

/** A message that is JSON, written so that one can read it; any other as it is. */
function readable(body: string) {
  if (!/^\s*[[{]/.test(body)) return body
  try {
    return JSON.stringify(JSON.parse(body), null, 2)
  } catch {
    return body
  }
}

/** Everything one line holds: the message, its trace, its attributes, and what was written around it. */
function LineSheet({ line: l, onOnly, onClose }: { line: LogLine; onOnly: (key: string, value: string) => void; onClose: () => void }) {
  const [around, setAround] = useState(false)
  const at = Date.parse(l.timestamp)
  const near = { service: [l.service], from: iso(at - 3_600_000), to: iso(at + 3_600_000), limit: 10 }
  const before = useApi<LogPage>(around ? '/v1/logs' : null, { ...near, before: l.ns })
  const after = useApi<LogPage>(around ? '/v1/logs' : null, { ...near, after: l.ns, order: 'asc' })
  const sorted = (o: Record<string, string>) => Object.entries(o).sort(([a], [b]) => a.localeCompare(b))
  const filter = (k: string, v: string) => <Button variant="ghost" size="icon-xs" aria-label={`Only lines with this ${k}`} title="Only lines with this" onClick={() => onOnly(k, v)}><Filter /></Button>
  return (
    <SideSheet
      label="Log line"
      title={<>{LEVELS[l.level]} from {l.service}</>}
      note={formatTime(at, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, ...hourOf() })}
      actions={<CopyButton value={l.body} label="the message" className="-mt-1 hover:bg-foreground/5" />}
      onClose={onClose}
    >
      <pre className="scrollbar-thin max-h-80 overflow-y-auto rounded-lg bg-raised p-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{readable(l.body)}</pre>
      {l.trace_id && <Button asChild className="-mt-3 justify-self-start"><Link to="/traces/$traceId" params={{ traceId: l.trace_id }} search={{ span: l.span_id || undefined }}><Waypoints />Open its trace</Link></Button>}
      <SheetPart title="Attributes"><KeyValues entries={sorted(l.attributes)} action={filter} /></SheetPart>
      <SheetPart title="Written around it">
        {around ? (
          <Once of={[before, after]} rows={8}><LogRows lines={[...(before.data?.logs ?? [])].reverse().concat(l, after.data?.logs ?? [])} chosen={(x) => x.id === l.id && x.ns === l.ns} /></Once>
        ) : (
          <Button variant="outline" size="sm" className="bg-foreground/6" onClick={() => setAround(true)}>Show ten lines before and after</Button>
        )}
      </SheetPart>
      <SheetPart title="Where it ran"><KeyValues entries={sorted(l.resource)} action={filter} /></SheetPart>
    </SideSheet>
  )
}

/** How many lines came when: failures at the foot, so that they can be compared, then warnings, then the rest. */
function Volume({ data, range, services }: { data?: LogHistogram; range: { from: number; to: number }; services?: string[] }) {
  const markers = useDeployMarkers(range, services)
  const { times, series } = useMemo(() => {
    const step = (data?.interval_seconds ?? 60) * 1000
    // From the first whole bucket: one the range starts part-way into holds only part of its time and reads low.
    const start = Math.ceil(range.from / step) * step
    const times = Array.from({ length: Math.max(0, Math.ceil((range.to - start) / step)) }, (_, i) => (start + i * step) / 1000)
    const of = (label: string, color: string, is: (level: string) => boolean) => {
      const values: number[] = times.map(() => 0)
      for (const b of data?.buckets ?? []) {
        const i = (Date.parse(b.time) - start) / step
        if (is(b.level) && i in values) values[i]! += b.count
      }
      return { label, color, values }
    }
    const series = [of('Errors', 'var(--red)', isBad), of('Warnings', 'var(--amber)', (l) => l === 'warn'), of('The rest', 'var(--bar)', (l) => !isBad(l) && l !== 'warn')]
    return { times, series: series.filter((s) => s.values.some(Boolean)) }
  }, [data, range.from, range.to])
  if (!data) return <ChartSkeleton height={104} />
  if (!series.length) return null
  return <TimeSeries times={times} series={series} height={104} quiet bars sums format={(v) => compact(v)} markers={markers} />
}

type Pattern = { pattern: string; count: number; share: number; level: LogLine['level']; services: string[]; sample: string; first: string; last: string }
const MASKED = /(<(?:n|hex|uuid|email)>|"<str>")/

/** The longest stretch of whole words in a pattern with nothing masked: what to search for to find its lines. */
const literal = (pattern: string) =>
  pattern
    .split(MASKED)
    .map((p, i, all) => (i % 2 ? '' : p.replace(i ? /^[a-z0-9]+/i : '', '').replace(i < all.length - 1 ? /[a-z0-9]+$/i : '', '').trim()))
    .reduce((a, b) => (b.length > a.length ? b : a), '')

/** Similar lines grouped, commonest first: thousands of lines read as a few dozen kinds of message. */
function Patterns({ filters, onOpen }: { filters: Params; onOpen: (q: string) => void }) {
  const answer = useApi<{ sampled: number; truncated: boolean; patterns: Pattern[] }>('/v1/logs/patterns', filters)
  const data = answer.data
  return (
    <Once of={[answer]} rows={12}>
      <section aria-label="Log patterns" className="grid grid-cols-[minmax(0,1fr)] gap-2">
        {!!data?.patterns.length && (
          <p className="text-muted-foreground">
            {data.patterns.length} kinds of message in {data.truncated ? `the latest ${compact(data.sampled)}` : compact(data.sampled)} lines. What differs from line to line is grey.
          </p>
        )}
        <DataTable
          rows={data?.patterns ?? []}
          rowKey={(p) => p.pattern}
          onRowClick={(p) => onOpen(literal(p.pattern))}
          empty={<Empty icon={<ScrollText />} title="No lines match">Widen the time range or take a filter off.</Empty>}
          columns={[
            {
              key: 'pattern',
              header: 'Message',
              cell: (p) => (
                <code className="block min-w-64 py-2 font-mono text-xs leading-5 font-normal whitespace-normal [overflow-wrap:anywhere]" title={`For example: ${p.sample}`}>
                  {p.pattern.split(MASKED).map((part, i) => (i % 2 ? <Mask key={i}>{part}</Mask> : part))}
                </code>
              ),
              sort: (p) => p.pattern,
            },
            { key: 'level', header: 'Level', cell: (p) => <Level level={p.level} />, sort: (p) => Object.keys(LEVELS).indexOf(p.level) },
            { key: 'from', header: 'From', cell: (p) => <>{p.services.slice(0, 3).join(', ')}{p.services.length > 3 && ` and ${p.services.length - 3} more`}</> },
            { key: 'last', header: 'Last', cell: (p) => ago(p.last), sort: (p) => p.last, align: 'right' },
            { key: 'count', header: 'Lines', cell: (p) => compact(p.count), sort: (p) => p.count, align: 'right' },
            { key: 'share', header: 'Share', cell: (p) => <span className="flex items-center justify-end gap-3"><Meter value={p.share} tone={isBad(p.level) ? 'red' : p.level === 'warn' ? 'amber' : undefined} className="w-24" /><span className="num w-18 text-right">{p.share >= 0.001 ? percent(p.share) : 'under 0.1%'}</span></span>, sort: (p) => p.share, align: 'right' },
          ]}
        />
      </section>
    </Once>
  )
}

/** The part of a message that differs from line to line: what it is, without its brackets. */
const Mask = ({ children }: { children: string }) => <span className="mx-px rounded-md bg-fill px-1.5 py-0.5 text-muted-foreground">{children.replace(/["<>]/g, '')}</span>
