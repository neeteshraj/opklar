import { useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { TimeSeries } from '@/components/chart'
import { Bot, Search } from '@/components/icons'
import { DataTable, Empty, ErrorBox, Loading, Panel, Segmented, ServiceName, Stat, StatStrip, seriesColor } from '@/components/kit'
import { CodeBlock } from '@/components/setup'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Input } from '@/components/ui/input'
import { useApi } from '@/lib/api'
import { ago, compact, duration, percent } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Model = { model: string; provider: string; calls: number; errors: number; p50_ms: number; p95_ms: number; input_tokens: number; output_tokens: number; cost: number | null }
type Call = { time: string; trace_id: string; span_id: string; service: string; name: string; model: string; provider: string; operation: string; duration_ms: number; input_tokens: number; output_tokens: number; cost: number | null; failed: boolean }
type Bucket = { t: number; calls: number; errors: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number; avg_ms: number; p95_ms: number }
type Overview = {
  step: number
  totals: { calls: number; errors: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number; avg_ms: number; cost: number | null }
  previous: { calls: number; errors: number; input_tokens: number; output_tokens: number; avg_ms: number; cost: number | null }
  models: Model[]
  series: { t: number; model: string; calls: number; tokens: number }[]
  buckets: Bucket[]
  errors: { type: string; errors: number; model: string }[]
  services: { service: string; calls: number; tokens: number; cost: number | null }[]
  recent: Call[]
}

const money = (v: number | null) => (v === null ? '–' : v < 0.01 && v > 0 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`)
const KINDS = [
  { key: 'input_tokens', label: 'input' },
  { key: 'output_tokens', label: 'output' },
  { key: 'cache_read_tokens', label: 'cache read' },
  { key: 'cache_write_tokens', label: 'cache write' },
] as const

/**
 * How a figure moved against the window before: the text, and a colour only when the direction is good or bad.
 * `better` says which way is good; leave it out for counts that are neither.
 */
function change(now: number, before: number, better?: 'up' | 'down') {
  if (!before) return null
  const d = (now - before) / before
  if (Math.abs(d) < 0.005) return { text: 'no change vs previous', tone: '' }
  const good = better === undefined ? null : (d > 0) === (better === 'up')
  return { text: `${d > 0 ? '+' : ''}${(d * 100).toFixed(1)}% vs previous`, tone: good === null ? '' : good ? 'text-ok' : 'text-error' }
}
const Delta = ({ c, fallback }: { c: ReturnType<typeof change>; fallback?: string }) => (c ? <span className={c.tone}>{c.text}</span> : <>{fallback}</>)
/** A figure inside a sentence, set apart so the eye finds it. */
const Figure = ({ children }: { children: React.ReactNode }) => <span className="num rounded-[3px] bg-primary/10 px-1 py-px text-[12px] text-primary">{children}</span>

/** Language-model calls from GenAI spans: which models, how many tokens, how slow, what failed, what it cost. */
export function LlmPage() {
  const range = useTimeRange('24h', '7d')
  const navigate = useNavigate()
  const { data, error, isLoading } = useApi<Overview>('/v1/llm', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const [split, setSplit] = useState<'model' | 'kind'>('model')
  const [query, setQuery] = useState('')
  const t = data?.totals
  const p = data?.previous

  // Every bucket in the range, so a quiet hour shows as a gap rather than squeezing the axis.
  const times = useMemo(() => {
    if (!data) return []
    const out: number[] = []
    for (let x = Math.floor(range.from / 1000 / data.step) * data.step; x < range.to / 1000; x += data.step) out.push(x)
    return out
  }, [data, range.from, range.to])
  const at = useMemo(() => new Map(times.map((x, i) => [x, i])), [times])
  const byBucket = useMemo(() => new Map((data?.buckets ?? []).map((b) => [b.t, b])), [data])

  const tokenSeries = useMemo(() => {
    if (!data) return []
    if (split === 'kind') return KINDS.map((k, i) => ({ label: k.label, color: seriesColor(i), values: times.map((x) => byBucket.get(x)?.[k.key] ?? 0) })).filter((s) => s.values.some((v) => v > 0))
    // Busiest first, as in Calls by model, so a model keeps one colour across the page.
    const seen = new Set(data.series.map((s) => s.model))
    const models = data.models.map((m) => m.model).filter((m) => seen.has(m))
    return models.map((m, i) => {
      const values: (number | null)[] = times.map(() => 0)
      for (const s of data.series) if (s.model === m && at.has(s.t)) values[at.get(s.t)!] = s.tokens
      return { label: m, color: seriesColor(i), values }
    })
  }, [data, split, times, at, byBucket])

  const errorRate = t && t.calls ? t.errors / t.calls : 0
  const prevErrorRate = p && p.calls ? p.errors / p.calls : 0
  const pts = p?.calls ? (prevErrorRate - errorRate) * 100 : null
  const maxCalls = Math.max(1, ...(data?.models ?? []).map((m) => m.calls))
  const maxErrors = Math.max(1, ...(data?.errors ?? []).map((e) => e.errors))
  const slowest = Math.max(1, ...(data?.recent ?? []).map((c) => c.duration_ms))
  const q = query.trim().toLowerCase()
  const calls = (data?.recent ?? []).filter((c) => !q || `${c.service} ${c.model} ${c.operation} ${c.name} ${c.provider}`.toLowerCase().includes(q))
  const tokens = (t?.input_tokens ?? 0) + (t?.output_tokens ?? 0)

  return (
    <>
      <PageBar title="LLM">
        <TimeRangePicker fallback="24h" max="7d" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={error} />
        {!isLoading && t && t.calls === 0 ? (
          <Instrument />
        ) : (
          <>
            <StatStrip loading={isLoading}>
              <Stat label="Calls" value={compact(t?.calls)} hint={<Delta c={change(t?.calls ?? 0, p?.calls ?? 0)} fallback="nothing before to compare" />} />
              <Stat
                label="Success rate"
                value={percent(1 - errorRate)}
                tone={errorRate >= 0.05 ? 'error' : errorRate >= 0.01 ? 'warn' : 'ok'}
                hint={pts === null ? `${compact(t?.errors)} failed` : <span className={Math.abs(pts) < 0.05 ? '' : pts > 0 ? 'text-ok' : 'text-error'}>{pts >= 0 ? '+' : ''}{pts.toFixed(1)} pts vs previous</span>}
              />
              <Stat label="Tokens" value={compact(tokens)} hint={<Delta c={change(tokens, (p?.input_tokens ?? 0) + (p?.output_tokens ?? 0))} fallback={`${compact(t?.input_tokens)} in, ${compact(t?.output_tokens)} out`} />} />
              <Stat label="Average latency" value={duration(t?.avg_ms)} hint={<Delta c={change(t?.avg_ms ?? 0, p?.avg_ms ?? 0, 'down')} />} />
              <Stat label="Cost" value={money(t?.cost ?? null)} hint={t?.cost === null ? 'not reported by the instrumentation' : <Delta c={change(t?.cost ?? 0, p?.cost ?? 0)} fallback="as reported" />} />
            </StatStrip>

            <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <Panel
                title="Tokens over time"
                actions={<Segmented label="Split by" value={split} onChange={setSplit} options={[{ value: 'model', label: 'Model' }, { value: 'kind', label: 'Kind' }]} />}
                bodyClassName="p-3"
              >
                {data ? <TimeSeries times={times} series={tokenSeries} bars height={230} format={(v) => compact(v)} /> : <Loading rows={6} />}
              </Panel>
              <Panel title="Insights" bodyClassName="grid content-start gap-3 p-4 text-[13px] leading-relaxed">
                {data ? <Insights data={data} /> : <Loading rows={4} />}
              </Panel>
            </div>

            <div className="grid gap-3 lg:grid-cols-3">
              <Panel title="Calls by model" bodyClassName="grid content-start gap-3 p-3">
                {(data?.models ?? []).slice(0, 6).map((m, i) => (
                  <div key={m.model} className="grid gap-1.5">
                    <div className="flex items-baseline gap-2 text-[12px]">
                      <span className="num min-w-0 flex-1 truncate" title={m.model}>{m.model}</span>
                      <span className="text-[11px] text-faint">{percent(m.calls / Math.max(1, t?.calls ?? 1))}</span>
                      <span className="num w-14 text-right font-medium">{compact(m.calls)}</span>
                    </div>
                    <div className="relative h-1.5 rounded-full bg-secondary">
                      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${(m.calls / maxCalls) * 100}%`, background: seriesColor(i) }} />
                    </div>
                  </div>
                ))}
                {isLoading && <Loading rows={4} />}
              </Panel>
              <Panel title="Latency" bodyClassName="p-3">
                {data ? (
                  <TimeSeries
                    times={times}
                    height={170}
                    format={(v) => duration(v)}
                    series={[
                      { label: 'average', color: 'var(--s2)', values: times.map((x) => byBucket.get(x)?.avg_ms ?? null) },
                      { label: 'p95', color: 'var(--s1)', values: times.map((x) => byBucket.get(x)?.p95_ms ?? null) },
                    ]}
                  />
                ) : (
                  <Loading rows={4} />
                )}
              </Panel>
              <Panel title="Failures by type" bodyClassName="grid content-start gap-3 p-3">
                {data && data.errors.length === 0 && <p className="py-8 text-center text-[12.5px] text-muted-foreground">No failed calls in this range.</p>}
                {(data?.errors ?? []).map((e) => (
                  <div key={e.type} className="grid gap-1.5">
                    <div className="flex items-baseline gap-2 text-[12px]">
                      <span className="num min-w-0 flex-1 truncate" title={e.type}>{e.type}</span>
                      <span className="num truncate text-[11px] text-faint">{e.model}</span>
                      <span className="num w-10 text-right font-medium text-error">{compact(e.errors)}</span>
                    </div>
                    <div className="relative h-1.5 rounded-full bg-secondary">
                      <div className="absolute inset-y-0 left-0 rounded-full bg-error" style={{ width: `${(e.errors / maxErrors) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </Panel>
            </div>

            <Panel title="Models" bodyClassName="p-1">
              {isLoading ? (
                <Loading rows={4} />
              ) : (
                <DataTable
                  rows={data?.models ?? []}
                  rowKey={(m) => m.model}
                  initialSort={{ key: 'calls', desc: true }}
                  columns={[
                    { key: 'model', header: 'Model', cell: (m) => <span className="num">{m.model}</span>, sort: (m) => m.model },
                    { key: 'provider', header: 'Provider', cell: (m) => <span className="text-muted-foreground">{m.provider || '–'}</span>, sort: (m) => m.provider },
                    { key: 'calls', header: 'Calls', align: 'right', cell: (m) => compact(m.calls), sort: (m) => m.calls },
                    { key: 'errors', header: 'Errors', align: 'right', cell: (m) => <span className={m.errors / m.calls >= 0.05 ? 'text-error' : m.errors ? 'text-warn' : ''}>{percent(m.errors / m.calls)}</span>, sort: (m) => m.errors / m.calls },
                    { key: 'p50', header: 'p50', align: 'right', cell: (m) => duration(m.p50_ms), sort: (m) => m.p50_ms },
                    { key: 'p95', header: 'p95', align: 'right', cell: (m) => duration(m.p95_ms), sort: (m) => m.p95_ms },
                    { key: 'in', header: 'Input tokens', align: 'right', cell: (m) => compact(m.input_tokens), sort: (m) => m.input_tokens },
                    { key: 'out', header: 'Output tokens', align: 'right', cell: (m) => compact(m.output_tokens), sort: (m) => m.output_tokens },
                    { key: 'cost', header: 'Cost', align: 'right', cell: (m) => money(m.cost), sort: (m) => m.cost ?? -1 },
                  ]}
                />
              )}
            </Panel>

            <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)]">
              <Panel title="By service" bodyClassName="p-1">
                <DataTable
                  rows={data?.services ?? []}
                  rowKey={(s) => s.service}
                  initialSort={{ key: 'tokens', desc: true }}
                  columns={[
                    { key: 'service', header: 'Service', cell: (s) => <ServiceName name={s.service} />, sort: (s) => s.service },
                    { key: 'calls', header: 'Calls', align: 'right', cell: (s) => compact(s.calls), sort: (s) => s.calls },
                    { key: 'tokens', header: 'Tokens', align: 'right', cell: (s) => compact(s.tokens), sort: (s) => s.tokens },
                    { key: 'cost', header: 'Cost', align: 'right', cell: (s) => money(s.cost), sort: (s) => s.cost ?? -1 },
                  ]}
                />
              </Panel>
              <Panel
                title={<>Latest calls <span className="num ml-1 text-faint">{calls.length}</span></>}
                actions={
                  <label className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-faint" />
                    <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Model, service or operation" aria-label="Find calls" className="h-7 w-56 pl-7 text-[12px]" />
                  </label>
                }
                bodyClassName="max-h-[560px] overflow-auto p-1"
              >
                <DataTable
                  rows={calls}
                  rowKey={(c) => c.span_id}
                  onRowClick={(c) => navigate({ to: '/traces/$traceId', params: { traceId: c.trace_id }, search: { span: c.span_id } })}
                  empty={<p className="py-8 text-center text-[12.5px] text-muted-foreground">No calls match.</p>}
                  columns={[
                    {
                      key: 'status',
                      header: 'Status',
                      cell: (c) => (
                        <span className="flex items-center gap-2 whitespace-nowrap">
                          <span className={cn('size-1.5 rounded-full', c.failed ? 'bg-error' : 'bg-ok')} />
                          {c.failed ? 'Failed' : 'OK'}
                        </span>
                      ),
                      sort: (c) => Number(c.failed),
                    },
                    { key: 'model', header: 'Model', cell: (c) => <span className="num block max-w-[22ch] truncate" title={c.model}>{c.model}</span>, sort: (c) => c.model },
                    { key: 'service', header: 'Service', cell: (c) => <span className="block max-w-[18ch] truncate text-muted-foreground">{c.service}</span>, sort: (c) => c.service },
                    {
                      key: 'latency',
                      header: 'Latency',
                      cell: (c) => (
                        <span className="flex items-center gap-2">
                          <span className="relative h-1 w-16 rounded-full bg-secondary">
                            <span className={cn('absolute inset-y-0 left-0 rounded-full', c.failed ? 'bg-error' : 'bg-primary')} style={{ width: `${Math.max(4, (c.duration_ms / slowest) * 100)}%` }} />
                          </span>
                          <span className="num w-14 text-right">{duration(c.duration_ms)}</span>
                        </span>
                      ),
                      sort: (c) => c.duration_ms,
                    },
                    { key: 'tokens', header: 'Tokens', align: 'right', cell: (c) => <span className="num" title={`${c.input_tokens} in, ${c.output_tokens} out`}>{compact(c.input_tokens + c.output_tokens)}</span>, sort: (c) => c.input_tokens + c.output_tokens },
                    { key: 'cost', header: 'Cost', align: 'right', cell: (c) => money(c.cost), sort: (c) => c.cost ?? -1 },
                    { key: 'time', header: 'Started', align: 'right', cell: (c) => <span className="whitespace-nowrap text-muted-foreground" title={c.time}>{ago(c.time)}</span>, sort: (c) => c.time },
                  ]}
                />
              </Panel>
            </div>
          </>
        )}
      </div>
    </>
  )
}

/** What changed and what stands out, in a few sentences built from the figures above. */
function Insights({ data }: { data: Overview }) {
  const { totals: t, previous: p, models, errors } = data
  const lines: React.ReactNode[] = []
  const tokens = t.input_tokens + t.output_tokens
  const before = p.input_tokens + p.output_tokens
  if (before) {
    const d = (tokens - before) / before
    lines.push(<>Token use {d >= 0 ? 'rose' : 'fell'} by <Figure>{Math.abs(d * 100).toFixed(1)}%</Figure> against the previous period.</>)
  }
  if (models[0] && t.calls) lines.push(<><span className="num">{models[0].model}</span> made <Figure>{percent(models[0].calls / t.calls)}</Figure> of calls.</>)
  if (p.avg_ms && t.avg_ms) {
    const d = (t.avg_ms - p.avg_ms) / p.avg_ms
    if (Math.abs(d) >= 0.01) lines.push(<>Average latency {d < 0 ? 'improved' : 'worsened'} by <Figure>{Math.abs(d * 100).toFixed(1)}%</Figure>, to {duration(t.avg_ms)}.</>)
  }
  const slow = [...models].sort((a, b) => b.p95_ms - a.p95_ms)[0]
  if (slow && models.length > 1) lines.push(<>The slowest model is <span className="num">{slow.model}</span>, at <Figure>{duration(slow.p95_ms)}</Figure> p95.</>)
  if (errors[0] && t.errors) lines.push(<><span className="num">{errors[0].type}</span> caused <Figure>{percent(errors[0].errors / t.errors)}</Figure> of failures, most often on <span className="num">{errors[0].model}</span>.</>)
  if (t.cache_read_tokens && t.input_tokens) lines.push(<>Prompt caching served <Figure>{percent(t.cache_read_tokens / t.input_tokens)}</Figure> of input tokens.</>)
  if (t.calls && t.input_tokens) lines.push(<>Each call averaged <Figure>{compact(Math.round(t.input_tokens / t.calls))}</Figure> tokens in and <Figure>{compact(Math.round(t.output_tokens / t.calls))}</Figure> out.</>)
  if (!lines.length) return <p className="text-muted-foreground">More calls will tell more. Insights compare this range with the one before it.</p>
  return (
    <>
      {lines.slice(0, 5).map((l, i) => (
        // Rebuilt from the figures on every load, never reordered in place: the index is a stable key.
        <p key={i} className="text-muted-foreground [&_.num]:text-foreground">{l}</p>
      ))}
    </>
  )
}

/** No model calls yet: how to make them show, in the language most LLM apps are written in. */
function Instrument() {
  return (
    <Panel bodyClassName="grid gap-4 p-6">
      <Empty icon={<Bot className="size-5" />} title="No language-model calls in this range">
        Opklar reads the OpenTelemetry GenAI conventions from spans: the model, the tokens in and out, how long it took and whether it failed. Any instrumentation that follows them shows up here, with the trace each call belongs to.
      </Empty>
      <div className="mx-auto grid w-full max-w-2xl gap-3">
        <p className="text-[12.5px] text-muted-foreground">Python, with OpenAI: the official instrumentation, then the same exporter variables as any service (Settings, Connect data).</p>
        <CodeBlock code={'pip install opentelemetry-instrumentation-openai-v2\nopentelemetry-instrument python app.py'} />
        <p className="text-[12.5px] text-muted-foreground">OpenLIT and OpenLLMetry instrument Anthropic, OpenAI, Bedrock, LangChain, LlamaIndex and vector databases the same way, and report cost (gen_ai.usage.cost), which Opklar shows as reported.</p>
      </div>
    </Panel>
  )
}
