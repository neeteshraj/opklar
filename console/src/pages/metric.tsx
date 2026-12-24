import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { AddToDashboard } from '@/components/add-to-dashboard'
import { type ChartSeries, TimeSeries } from '@/components/chart'
import { FilterBar } from '@/components/filters'
import { BellRing, LineChart } from '@/components/icons'
import { ChartSkeleton, DataTable, Empty, ErrorBox, Panel, Stat, StatStrip, State } from '@/components/kit'
import { GroupBy, useMetric } from '@/components/metric-chart'
import { FEW, figureColumns, figuresOf, inkOf, type Line, linesOf, type Metric, ownColor, SIX_KEYS, slowed } from '@/components/metric-lines'
import { AGGREGATIONS, isFiring, isSilent, type MetricRule, reporterOf, toneOf, unitInWords } from '@/components/metric-words'
import { AggregationPick, MetricWhere } from '@/components/query-fields'
import { PageBar } from '@/components/shell'
import { Facts } from '@/components/side-sheet'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { type MetricInfo, type MetricKeys, useApi } from '@/lib/api'
import { ago, isNum, metricFormat, when } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

const KINDS: Record<string, string> = {
  gauge: 'Gauge, a value as it is at the moment',
  updown: 'Up-down counter, a count that rises and falls',
  counter: 'Counter, a count that only rises',
  histogram: 'Histogram, how many fell into which range',
  summary: 'Summary, percentiles its sender worked out',
}

const nameOf = (agg = '') => AGGREGATIONS[agg]?.label ?? 'It'
/** What a rule fires for, with the number: "db-1, /data is at 93%, above 90%". Else what it is called. */
function wrongOf({ name, query, condition: c, state }: MetricRule, unit: string) {
  const worst = state?.breaches.find((b) => b.value === state.value) ?? state?.breaches[0]
  if (c.type !== 'threshold' || !isNum(worst?.value)) return name
  const print = metricFormat(unit, query.agg ?? '')
  return `${Object.values(worst.labels).join(', ') || nameOf(query.agg)} is at ${print(worst.value)}, ${c.op} ${print(c.threshold)}`
}

/** Without its last step, which lies only partly in a period that is over: a count reads low there. */
const cutOff = (m: Metric): Metric => ({ ...m, series: m.series.map((s) => ({ ...s, values: s.values.toSpliced(-1, 1, null) })) })

/** One metric: what is wrong with it, if anything, a chart, then the lines in it as a table, or what the one line comes to. */
export function MetricPage({ info, rules, noRules, back }: { info: MetricInfo; rules?: MetricRule[]; noRules: unknown; back: () => void }) {
  const canAlert = useCan('alerts:write')
  const search = useSearch({ from: '/metrics' })
  const navigate = useNavigate({ from: '/metrics' })
  const set = (patch: Partial<typeof search>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  const range = useTimeRange()
  const agg = search.agg && info.aggregations.includes(search.agg) ? search.agg : info.aggregations[0]
  const groupBy = search.group_by ?? []
  const where = search.where ?? []
  const query = { metric: info.metric, agg, group_by: search.group_by, where: search.where }
  const attributes = useApi<MetricKeys>(`/v1/metrics/${encodeURIComponent(info.metric)}/attributes`, { from: iso(range.from), to: iso(range.to) })
  const keys = attributes.data?.keys ?? []
  const m = useMetric(query, range)
  // The same span of time just before.
  const span = range.to - range.from
  const before = useMetric(search.compare ? query : null, { from: range.from - span, to: range.to - span })
  const failed = [m, before].find((x) => x.result.error && !x.missing)?.result.error ?? attributes.error ?? noRules

  const firing = (rules ?? []).filter(isFiring)
  const slower = slowed(m)
  const wrong = firing[0] ? wrongOf(firing[0], info.unit) : slower && `${groupBy.length ? slower.line.label : nameOf(agg)} went from ${m.format(slower.was)} to ${m.format(slower.now)}`
  const watched = rules?.find((r) => r.condition.type === 'threshold' && (r.query.agg ?? info.aggregations[0]) === agg)?.condition
  const limit = watched?.type === 'threshold' ? { value: watched.threshold, label: `alert ${watched.op} ${m.format(watched.threshold)}`, below: watched.op === 'below' } : undefined
  const reporter = reporterOf(info.metric)
  const who = keys.find((k) => k.key === reporter)?.values.filter((s) => s && !s.startsWith('unknown_service')) ?? []

  return (
    <>
      <PageBar
        title={info.metric}
        back={back}
        state={
          firing[0] ? (
            <State tone={toneOf(firing[0])}>{firing.length === 1 ? '1 alert' : `${firing.length} alerts`} firing</State>
          ) : slower ? (
            <State tone="red">Much slower than before</State>
          ) : isSilent(info) ? (
            <State tone="grey">Last seen {ago(info.last_seen)}</State>
          ) : (
            <State tone={rules ? 'green' : 'grey'}>Reporting</State>
          )
        }
      >
        <AddToDashboard panel={{ title: info.metric, view: 'line', width: 6, query: { source: 'metrics', ...query } }} />
        {canAlert && <Button asChild size="sm"><Link to="/alerts" search={{ create: true, ...query }}><BellRing /> New alert</Link></Button>}
        <TimeRangePicker />
      </PageBar>
      <div className="page">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
          <FilterBar>
            <AggregationPick options={info.aggregations} value={agg} onChange={(agg) => set({ agg })} />
            <GroupBy keys={keys} value={groupBy} onChange={(g) => set({ group_by: g.length ? g : undefined })} />
            <MetricWhere keys={keys} where={where} onChange={(w) => set({ where: w.length ? w : undefined })} />
            <label className="flex h-8 cursor-pointer items-center gap-2.5 px-1.5 text-sm sm:ml-auto">
              <Checkbox checked={!!search.compare} onCheckedChange={(on) => set({ compare: on === true || undefined })} />
              Compare with the period before
            </label>
          </FilterBar>
          {wrong && (
            <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 pt-1">
              <h2 className="max-w-[46ch] min-w-0 text-2xl font-semibold tracking-[-0.025em] text-balance [overflow-wrap:anywhere]">{wrong}</h2>
              {firing[0] && <Button asChild variant="outline" size="sm"><Link to="/alerts/$id" params={{ id: firing[0].id }}>Open the alert</Link></Button>}
            </header>
          )}
          <ErrorBox error={failed} />
          {m.result.isLoading ? (
            <ChartSkeleton height={340} />
          ) : m.series.length === 0 ? (
            !m.result.error || m.missing ? <Empty icon={<LineChart />} title="Nothing in this time range">Look further back, or remove a filter.</Empty> : null
          ) : (
            <Lines key={groupBy.join()} m={m} before={!search.compare ? null : /^(rate|increase)$/.test(agg ?? '') ? cutOff(before) : before} worse={slower?.line.label} limit={limit} by={groupBy} />
          )}
        </div>
        <Panel title="About this metric">
          <Facts
            rows={[
              !!info.description && ['What it is', info.description],
              ['Kind', KINDS[info.kind] ?? info.kind],
              !!info.unit && ['Counted in', unitInWords(info.unit)],
              who.length > 0 && ['Reported by', reporter !== 'service' ? who.join(', ') : <span key="who" className="flex flex-wrap gap-x-3 gap-y-1">{who.map((s) => <Link key={s} to="/services/$service" params={{ service: s }} search={{ range: search.range, from: search.from, to: search.to } as never} className="underline decoration-faint underline-offset-3 hover:decoration-current">{s}</Link>)}</span>],
              ['Last seen', ago(info.last_seen)],
            ]}
          />
        </Panel>
      </div>
    </>
  )
}

/** The chart, and under it its lines by name. Pointing at a row brings its line out; pressing it leaves only that one, and any others pressed. */
function Lines({ m, before, worse, limit, by }: { m: Metric; before: Metric | null; worse?: string; limit?: { value: number; label: string; below: boolean }; by: string[] }) {
  const [picked, setPicked] = useState<string[]>([])
  const [pointed, setPointed] = useState<string>()
  const counts = m.headline === 'total'
  const rows = linesOf(m, (label, last) => label === worse || (!!limit && last !== undefined && (limit.below ? last < limit.value : last > limit.value)))
  const wasOf = (l: Line) => before?.series.find((b) => b.label === l.label)
  const usual = (l: Line) => figuresOf(wasOf(l)?.values ?? [])?.avg

  const chosen = rows.filter((l) => picked.includes(l.label))
  const shown = chosen.length ? chosen : rows
  const out = shown.find((l) => l.label === pointed)
  const ink = inkOf(shown)
  const bars = counts && !before
  const colorOf = (l: Line) => (rows.length === 1 && bars ? 'var(--bar)' : out && l !== out ? 'var(--bar)' : out ? (ownColor(l) ?? 'var(--s1)') : ink(l))
  // The one pointed at lies on top of the others.
  const drawn = out ? [out, ...shown.filter((l) => l !== out)] : shown
  // Lined up bucket for bucket: the n-th of the period before under the n-th now. Behind a line on its own it is grey.
  const overlay = drawn.filter((l) => wasOf(l) && (drawn.length <= FEW || colorOf(l) !== 'var(--bar)')).map((l): ChartSeries => ({ label: `${l.label}, the period before`, color: drawn.length === 1 ? 'var(--spark)' : colorOf(l), dashed: true, values: m.times.map((_, i) => wasOf(l)!.values[i] ?? null) }))
  const only = rows.length === 1 && !by.length ? rows[0]! : null
  const at = (v?: number) => only && v !== undefined ? when(iso(m.times[only.values.indexOf(v)]! * 1000)) : undefined
  const [first, average, ...ends] = figureColumns(m)

  return (
    <>
      <div className={SIX_KEYS}>
        <TimeSeries times={m.times} series={[...drawn.map((l) => ({ label: l.label, color: colorOf(l), values: l.values })), ...overlay]} height={340} format={(v) => m.format(v)} bars={bars} limit={limit} />
      </div>
      {only ? (
        <StatStrip className="pt-5">
          {counts && <Stat label="In all" value={m.format(only.sum)} hint={before && wasOf(only) ? `${m.format(wasOf(only)!.sum)} the period before` : undefined} />}
          <Stat label={average!.header} value={m.format(only.avg)} hint={isNum(usual(only)) ? `${m.format(usual(only))} the period before` : !counts && 'over the whole range'} />
          <Stat label="Lowest" value={m.format(only.min)} hint={at(only.min)} />
          <Stat label="Highest" value={m.format(only.max)} hint={at(only.max)} />
        </StatStrip>
      ) : (
        <Panel
          className="pt-5"
          title={rows.length === 1 ? '1 line' : `${rows.length} lines`}
          actions={chosen.length ? <Button variant="outline" size="sm" onClick={() => setPicked([])}>Show all {rows.length}</Button> : rows.length > 1 && <span className="text-sm text-muted-foreground">Press one to see it alone</span>}
        >
          <div
            onPointerOver={(e) => setPointed(lineAt(e.target))}
            onPointerLeave={() => setPointed(undefined)}
            onFocus={(e) => setPointed(lineAt(e.target))}
            onBlur={() => setPointed(undefined)}
          >
            <DataTable
              rows={rows}
              rowKey={(l) => l.label}
              onRowClick={(l) => setPicked((p) => (p.includes(l.label) ? p.filter((x) => x !== l.label) : [...p, l.label]))}
              columns={[
                {
                  key: 'line',
                  header: by.join(', '),
                  cell: (l) => (
                    <span className={cn('flex min-w-0 items-center gap-3', !shown.includes(l) && 'font-normal text-muted-foreground')} data-line={l.label}>
                      <span className={cn('size-[9px] shrink-0 rounded-full', !shown.includes(l) && 'shadow-[inset_0_0_0_1.5px_var(--bar)]')} style={shown.includes(l) ? { background: colorOf(l) } : undefined} />
                      <span className="max-w-[48ch] truncate" title={l.label}>{l.label}</span>
                    </span>
                  ),
                  sort: (l) => l.label,
                },
                first!,
                average!,
                ...(before ? [{ key: 'was', header: 'Period before', align: 'right' as const, cell: (l: Line) => m.format(usual(l)), sort: (l: Line) => usual(l) ?? -Infinity }] : []),
                ...ends,
              ]}
            />
          </div>
          {m.result.data?.truncated && <p className="pt-3 text-muted-foreground">These are the 30 largest. Filter, or group by fewer keys, to see the rest.</p>}
        </Panel>
      )}
    </>
  )
}
/** The line whose row something is in. */
const lineAt = (e: EventTarget) => (e as Element).closest('tr')?.querySelector<HTMLElement>('[data-line]')?.dataset.line
