import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { TimeSeries } from '@/components/chart'
import { SearchField } from '@/components/filters'
import { Bot } from '@/components/icons'
import { ChartSkeleton, type Column, DataTable, Delta, Empty, ErrorBox, errorTone, Lamp, Loading, Meter, Panel, Segmented, seriesColor, Stat, StatStrip, State, type Tone } from '@/components/kit'
import { byKind, byModel, type Call, type LlmCalls, type Model, standouts, tokensOf } from '@/components/llm-figures'
import { useDeployMarkers } from '@/components/metric-chart'
import { CodeBlock } from '@/components/setup'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { useApi } from '@/lib/api'
import { ago, clock, compact, duration, percent } from '@/lib/format'
import { iso, stepsOf } from '@/lib/time'
import { cn } from '@/lib/utils'

/** Calls to language models, read from GenAI spans: the tokens they take and what they cost, what fails and what is slow. */
export function LlmPage() {
  const range = useTimeRange('24h', '7d')
  const { data, error, isLoading } = useApi<LlmCalls>('/v1/llm', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const t = data?.totals
  const p = data?.previous
  const failed = t?.calls ? t.errors / t.calls : 0

  return (
    <>
      <PageBar title="LLM calls" state={!!t?.calls && <State tone={toneOf(failed)}>{t.errors ? `${compact(t.errors)} of ${calls(t.calls)} failed` : `${calls(t.calls)}, none failed`}</State>}>
        <TimeRangePicker fallback="24h" max="7d" />
      </PageBar>
      <div className="page @container">
        <ErrorBox error={error} />
        {t && !t.calls ? (
          <Instrument />
        ) : (data || isLoading) && (
          <>
            <StatStrip loading={isLoading}>
              <Stat label="Tokens" value={tokens(t && tokensOf(t))} hint={t && p && (tokensOf(t) ? <Delta now={tokensOf(t)} before={tokensOf(p)} /> : 'the calls do not report them')} />
              <Stat label="Cost" value={money(t?.cost)} hint={t?.cost === null ? <span title="gen_ai.usage.cost">the calls do not report it</span> : <Delta now={t?.cost ?? null} before={p?.cost ?? null} better="down" />} />
              <Stat label="Calls" value={compact(t?.calls)} hint={t && p && <Delta now={t.calls} before={p.calls} />} />
              <Stat label="Failed" value={percent(failed)} tone={failed >= 0.05 ? 'error' : failed >= 0.01 ? 'warn' : undefined} hint={p?.calls ? `${percent(p.errors / p.calls)} before` : calls(t?.errors)} />
              <Stat label="Average time" value={duration(t?.avg_ms)} hint={t && p && <Delta now={t.avg_ms} before={p.avg_ms} better="down" words={['slower', 'faster']} />} />
            </StatStrip>
            {data ? <Parts d={data} range={range} /> : <><ChartSkeleton height={240} /><Loading /></>}
          </>
        )}
      </div>
    </>
  )
}

const toneOf = (failed: number): Tone => (failed >= 0.05 ? 'red' : failed >= 0.01 ? 'amber' : 'green')
const calls = (n?: number) => `${compact(n)} ${n === 1 ? 'call' : 'calls'}`
/** No call takes none: a zero is one that does not say. */
const tokens = (n?: number) => compact(n || null)
const dollars = (digits: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits })
const [cents, finer] = [dollars(2), dollars(4)]
const money = (v: number | null | undefined) => (v == null ? '–' : (v > 0 && v < 0.01 ? finer : cents).format(v))

/** A share of the whole: the bar, for which a phone has no room, then the number. */
const Share = ({ of: whole, part, red = false }: { of: number; part: number; red?: boolean }) => (
  <span className="flex items-center justify-end gap-3">
    <Meter value={whole && part / whole} tone={red ? 'red' : undefined} className="w-20 max-sm:hidden @4xl:w-28" />
    <span className="num w-12 text-right">{percent(whole ? part / whole : null)}</span>
  </span>
)

function Parts({ d, range }: { d: LlmCalls; range: { from: number; to: number } }) {
  const navigate = useNavigate()
  const [by, setBy] = useState<'model' | 'kind'>('model')
  // Every bucket in the range, so that a quiet hour is an empty one and not a shorter day.
  const times = useMemo(() => stepsOf(range, d.step), [d.step, range.from, range.to])
  const rows = useMemo(() => (by === 'model' ? byModel(d.series, times) : byKind(d.buckets, times)), [d, by, times])
  const at = useMemo(() => new Map(d.buckets.map((b) => [b.t, b])), [d.buckets])
  // A new version is often why a call takes more than it did.
  const deploys = useDeployMarkers(range, d.services.map((s) => s.service))
  const said = standouts(d)
  const latest = (e: LlmCalls['errors'][number]) => ({ to: '/traces/$traceId', params: { traceId: e.trace_id! } }) as const
  // Only the commonest kinds of error are listed.
  const unlisted = d.totals.errors - d.errors.reduce((n, e) => n + e.errors, 0)

  return (
    <>
      <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-9', said.length > 0 && '@4xl:grid-cols-[minmax(0,1fr)_19rem]')}>
        <Panel title="Tokens over time" actions={rows.length > 0 && <Segmented label="Tokens by" value={by} onChange={setBy} options={[{ value: 'model', label: 'By model' }, { value: 'kind', label: 'By kind' }]} />}>
          {rows.length ? (
            <TimeSeries bars sums times={times} range={range} height={230} markers={deploys} format={(v) => compact(v)} series={rows.map((r, i) => ({ label: r.name, color: i ? seriesColor(i - 1) : 'var(--bar)', values: r.values }))} />
          ) : (
            <Empty slim title="No tokens are reported">The calls carry no <code>gen_ai.usage.input_tokens</code> or <code>gen_ai.usage.output_tokens</code>.</Empty>
          )}
        </Panel>
        {said.length > 0 && (
          <Panel title="What stands out" bodyClassName="grid gap-3.5">
            {said.map(([figure, words]) => (
              <p key={words} className="grid grid-cols-[4.25rem_minmax(0,1fr)] gap-x-3 text-pretty text-muted-foreground">
                <span className="num font-semibold text-foreground">{figure}</span>
                <span className="[overflow-wrap:anywhere]">{words}</span>
              </p>
            ))}
          </Panel>
        )}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-11 @4xl:grid-cols-2">
        <Panel title="What fails">
          <DataTable
            rows={d.errors}
            rowKey={(e) => e.type}
            onRowClick={d.errors.every((e) => e.trace_id) ? (e) => navigate(latest(e)) : undefined}
            empty={<Empty slim title="Nothing failed">Errors stand here by their kind, each with the model it hits most often.</Empty>}
            columns={[
              {
                key: 'type',
                header: 'Error',
                cell: (e) => (
                  <span className="grid max-w-[24rem] min-w-44 grid-cols-[minmax(0,1fr)] py-1 leading-tight">
                    <span className="truncate font-semibold" title={e.type}>{e.trace_id ? <Link {...latest(e)} tabIndex={-1} onClick={(x) => x.stopPropagation()}>{e.type}</Link> : e.type}</span>
                    <span className="truncate text-xs font-normal text-muted-foreground">most often on {e.model}</span>
                  </span>
                ),
              },
              { key: 'share', header: 'Of the failures', cell: (e) => <Share part={e.errors} of={d.totals.errors} red />, align: 'right' },
              { key: 'errors', header: 'Times', cell: (e) => <span className="font-semibold text-error">{compact(e.errors)}</span>, align: 'right' },
            ]}
          />
          {unlisted > 0 && <p className="pt-2 text-sm text-muted-foreground">{calls(unlisted)} failed in other ways.</p>}
        </Panel>
        <Panel title="How long they take">
          <TimeSeries
            times={times}
            range={range}
            height={190}
            markers={deploys}
            format={(v) => duration(v)}
            series={[
              { label: 'average', color: 'var(--spark)', values: times.map((x) => at.get(x)?.avg_ms ?? null) },
              { label: 'p95', color: 'var(--s1)', values: times.map((x) => at.get(x)?.p95_ms ?? null) },
            ]}
          />
        </Panel>
      </div>

      <Panel title="Models">
        <DataTable rows={d.models} rowKey={(m) => m.model} initialSort={{ key: 'calls', desc: true }} columns={modelColumns(d)} />
      </Panel>
      <Services d={d} />
      <Latest d={d} />
    </>
  )
}

/** A column that is only there where somebody reports what the calls cost. */
const costColumn = <T extends { cost: number | null }>(d: LlmCalls, print = money): Column<T>[] => (d.totals.cost === null ? [] : [{ key: 'cost', header: 'Cost', align: 'right', cell: (r) => print(r.cost), sort: (r) => r.cost ?? -1 }])

const modelColumns = (d: LlmCalls): Column<Model>[] => [
  {
    key: 'model',
    header: 'Model',
    cell: (m) => (
      <span className="grid max-w-[22rem] min-w-40 grid-cols-[9px_minmax(0,1fr)] items-center gap-x-3 py-1 leading-tight">
        <Lamp tone={toneOf(m.errors / m.calls)} />
        <span className="truncate font-semibold" title={m.model}>{m.model}</span>
        {m.provider && <span className="col-start-2 truncate text-xs font-normal text-muted-foreground">{m.provider}</span>}
      </span>
    ),
    // Those of one provider stand together.
    sort: (m) => `${m.provider} ${m.model}`,
  },
  { key: 'calls', header: 'Calls', align: 'right', cell: (m) => compact(m.calls), sort: (m) => m.calls },
  { key: 'share', header: 'Of all calls', align: 'right', cell: (m) => <Share part={m.calls} of={d.totals.calls} /> },
  { key: 'failed', header: 'Failed', align: 'right', cell: (m) => <span className={errorTone(m.errors / m.calls)}>{percent(m.errors / m.calls)}</span>, sort: (m) => m.errors / m.calls },
  { key: 'p50', header: 'p50', align: 'right', cell: (m) => duration(m.p50_ms), sort: (m) => m.p50_ms },
  { key: 'p95', header: 'p95', align: 'right', cell: (m) => duration(m.p95_ms), sort: (m) => m.p95_ms },
  { key: 'sent', header: 'Tokens sent', align: 'right', cell: (m) => tokens(m.input_tokens), sort: (m) => m.input_tokens },
  { key: 'received', header: 'Tokens received', align: 'right', cell: (m) => tokens(m.output_tokens), sort: (m) => m.output_tokens },
  ...costColumn<Model>(d),
]

function Services({ d }: { d: LlmCalls }) {
  const keep = useSearch({ from: '/llm' })
  const navigate = useNavigate()
  const to = (service: string) => ({ to: '/services/$service', params: { service }, search: keep }) as const
  return (
    <Panel title="Services">
      <DataTable
        rows={d.services}
        rowKey={(s) => s.service}
        onRowClick={(s) => navigate(to(s.service))}
        initialSort={{ key: 'tokens', desc: true }}
        columns={[
          { key: 'service', header: 'Service', cell: (s) => <Link {...to(s.service)} tabIndex={-1} onClick={(e) => e.stopPropagation()} className="font-semibold">{s.service}</Link>, sort: (s) => s.service },
          { key: 'calls', header: 'Calls', align: 'right', cell: (s) => compact(s.calls), sort: (s) => s.calls },
          { key: 'tokens', header: 'Tokens', align: 'right', cell: (s) => tokens(s.tokens), sort: (s) => s.tokens },
          { key: 'share', header: 'Of all tokens', align: 'right', cell: (s) => <Share part={s.tokens} of={tokensOf(d.totals)} /> },
          ...costColumn<LlmCalls['services'][number]>(d),
        ]}
      />
    </Panel>
  )
}

/** The calls themselves, the newest first; each opens in its trace. */
function Latest({ d }: { d: LlmCalls }) {
  const navigate = useNavigate()
  const [find, setFind] = useState('')
  const needle = find.trim().toLowerCase()
  const found = d.recent.filter((c) => `${c.service} ${c.model} ${c.operation} ${c.name} ${c.provider} ${c.failed ? 'failed' : ''}`.toLowerCase().includes(needle))
  const slowest = Math.max(1, ...d.recent.map((c) => c.duration_ms))
  const to = (c: Call) => ({ to: '/traces/$traceId', params: { traceId: c.trace_id }, search: { span: c.span_id } }) as const
  return (
    <Panel
      title={needle ? `${found.length} of the latest ${calls(d.recent.length)}` : d.recent.length < d.totals.calls ? `The latest ${calls(d.recent.length)}` : 'All calls'}
      actions={<SearchField value={find} onChange={setFind} placeholder="Model, service or operation" label="Find calls" className="w-64" />}
    >
      <DataTable
        rows={found}
        rowKey={(c) => c.span_id}
        onRowClick={(c) => navigate(to(c))}
        empty={<Empty slim title="No call matches">Try a part of its model, its service or what it does.</Empty>}
        columns={[
          {
            key: 'model',
            header: 'Call',
            cell: (c) => (
              <span className="flex max-w-[20rem] items-center gap-2.5" title={c.name}>
                <Lamp tone={c.failed ? 'red' : 'grey'} says={c.failed ? 'failed' : undefined} />
                <Link {...to(c)} tabIndex={-1} onClick={(e) => e.stopPropagation()} className="truncate font-semibold">{c.model}</Link>
                {c.operation && <span className="text-sm font-normal text-muted-foreground">{c.operation}</span>}
              </span>
            ),
            sort: (c) => c.model,
          },
          { key: 'service', header: 'Service', cell: (c) => <span className="block max-w-[18ch] truncate">{c.service}</span>, sort: (c) => c.service },
          {
            key: 'duration',
            header: 'Time taken',
            align: 'right',
            cell: (c) => (
              <span className="flex items-center justify-end gap-3">
                <span className="block h-2 w-28 max-sm:hidden @4xl:w-32"><span className={cn('block h-full min-w-[3px] rounded-[3px]', c.failed ? 'bg-red' : 'bg-bar')} style={{ width: `${(c.duration_ms / slowest) * 100}%` }} /></span>
                <span className="w-16 text-foreground">{duration(c.duration_ms)}</span>
              </span>
            ),
            sort: (c) => c.duration_ms,
          },
          { key: 'sent', header: 'Tokens sent', align: 'right', cell: (c) => tokens(c.input_tokens), sort: (c) => c.input_tokens },
          // What failed comes first when one sorts by the answer.
          { key: 'received', header: 'Tokens received', align: 'right', cell: (c) => (c.failed ? <span className="font-medium text-error">failed{c.output_tokens > 0 && ` after ${compact(c.output_tokens)}`}</span> : tokens(c.output_tokens)), sort: (c) => (c.failed ? Number.POSITIVE_INFINITY : c.output_tokens) },
          // To the hundredth of a cent, all of them: one call costs next to nothing.
          ...costColumn<Call>(d, (v) => (v == null ? '–' : finer.format(v))),
          { key: 'time', header: 'When', align: 'right', cell: (c) => <span title={clock(c.time)}>{ago(c.time)}</span>, sort: (c) => c.time },
        ]}
      />
    </Panel>
  )
}

/** No calls yet: how to make them show, in the language most such services are written in. */
function Instrument() {
  return (
    <div className="mx-auto grid w-full max-w-[46rem] gap-5">
      <Empty icon={<Bot />} title="No calls to a language model in this time range">Widen it, or let your services report them: which model, how many tokens, how long it took and whether it failed.</Empty>
      <p>
        Any instrumentation that follows OpenTelemetry&apos;s GenAI conventions will do. For OpenAI in Python this is the official one, beside what every service sets under{' '}
        <Link to="/settings" search={{ section: 'connect' }} className="underline decoration-faint underline-offset-3 hover:decoration-current">Connect data</Link>:
      </p>
      <CodeBlock code={'pip install opentelemetry-instrumentation-openai-v2\nopentelemetry-instrument python app.py'} />
      <p className="text-muted-foreground">OpenLIT and OpenLLMetry do the same for Anthropic, OpenAI, Bedrock, LangChain, LlamaIndex and vector databases. They also report the cost (<code>gen_ai.usage.cost</code>), and Opklar shows it as they report it.</p>
    </div>
  )
}
