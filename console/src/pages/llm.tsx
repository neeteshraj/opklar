import { Link } from '@tanstack/react-router'
import { useMemo } from 'react'
import { TimeSeries } from '@/components/chart'
import { Bot } from '@/components/icons'
import { DataTable, Empty, ErrorBox, Loading, Panel, ServiceName, Stat, StatStrip, seriesColor } from '@/components/kit'
import { CodeBlock } from '@/components/setup'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { useApi } from '@/lib/api'
import { clock, compact, duration, percent } from '@/lib/format'
import { iso } from '@/lib/time'

type Model = { model: string; provider: string; calls: number; errors: number; p50_ms: number; p95_ms: number; input_tokens: number; output_tokens: number; cost: number | null }
type Call = { time: string; trace_id: string; span_id: string; service: string; name: string; model: string; provider: string; operation: string; duration_ms: number; input_tokens: number; output_tokens: number; cost: number | null; failed: boolean }
type Overview = {
  step: number
  totals: { calls: number; errors: number; input_tokens: number; output_tokens: number; cost: number | null }
  models: Model[]
  series: { t: number; model: string; calls: number; tokens: number }[]
  services: { service: string; calls: number; tokens: number; cost: number | null }[]
  recent: Call[]
}

const money = (v: number | null) => (v === null ? '–' : v < 0.01 && v > 0 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`)

/** Language-model calls from GenAI spans: which models, how many tokens, how slow, what failed, what it cost. */
export function LlmPage() {
  const range = useTimeRange('24h', '7d')
  const { data, error, isLoading } = useApi<Overview>('/v1/llm', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const t = data?.totals

  // Tokens over time, one stacked series per model, on the response's own buckets.
  const chart = useMemo(() => {
    if (!data?.series.length) return null
    // Every bucket in the range, so a quiet hour shows as a gap rather than squeezing the axis.
    const times: number[] = []
    for (let x = Math.floor(range.from / 1000 / data.step) * data.step; x < range.to / 1000; x += data.step) times.push(x)
    const index = new Map(times.map((x, i) => [x, i]))
    const models = [...new Set(data.series.map((p) => p.model))]
    const series = models.map((m, i) => {
      const values: (number | null)[] = times.map(() => 0)
      for (const p of data.series) if (p.model === m) { const i = index.get(p.t); if (i !== undefined) values[i] = p.tokens }
      return { label: m, color: seriesColor(i), values }
    })
    return { times, series }
  }, [data, range.from, range.to])

  const maxCalls = Math.max(1, ...(data?.models ?? []).map((m) => m.calls))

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
              <Stat label="Calls" value={compact(t?.calls)} hint={t && t.errors ? `${compact(t.errors)} failed` : 'none failed'} />
              <Stat label="Error rate" value={percent(t && t.calls ? t.errors / t.calls : 0)} tone={t && t.calls && t.errors / t.calls >= 0.05 ? 'error' : t && t.calls && t.errors / t.calls >= 0.01 ? 'warn' : undefined} />
              <Stat label="Input tokens" value={compact(t?.input_tokens)} />
              <Stat label="Output tokens" value={compact(t?.output_tokens)} />
              <Stat label="Cost" value={money(t?.cost ?? null)} hint={t?.cost === null ? 'not reported by the instrumentation' : 'as reported'} />
            </StatStrip>
            <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <Panel title="Tokens over time, by model" bodyClassName="p-3">
                {chart ? <TimeSeries times={chart.times} series={chart.series} bars height={220} format={(v) => compact(v)} /> : <Loading rows={5} />}
              </Panel>
              <Panel title="Calls by model" bodyClassName="grid content-start gap-2.5 p-3">
                {(data?.models ?? []).slice(0, 8).map((m, i) => (
                  <div key={m.model} className="grid gap-1">
                    <div className="flex items-baseline gap-2 text-[12px]">
                      <span className="num min-w-0 flex-1 truncate" title={m.model}>{m.model}</span>
                      <span className="text-[11px] text-faint">{m.provider}</span>
                      <span className="num font-medium">{compact(m.calls)}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                      <div className="h-full rounded-full" style={{ width: `${(m.calls / maxCalls) * 100}%`, background: seriesColor(i) }} />
                    </div>
                  </div>
                ))}
                {isLoading && <Loading rows={4} />}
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
            <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <Panel title="By service" bodyClassName="p-1">
                <DataTable
                  rows={data?.services ?? []}
                  rowKey={(s) => s.service}
                  initialSort={{ key: 'tokens', desc: true }}
                  columns={[
                    { key: 'service', header: 'Service', cell: (s) => <ServiceName name={s.service} />, sort: (s) => s.service },
                    { key: 'calls', header: 'Calls', align: 'right', cell: (s) => compact(s.calls), sort: (s) => s.calls },
                    { key: 'tokens', header: 'Tokens', align: 'right', cell: (s) => compact(s.tokens), sort: (s) => s.tokens },
                  ]}
                />
              </Panel>
              <Panel title="Latest calls" bodyClassName="p-1">
                <ul className="num grid text-[12px]">
                  {(data?.recent ?? []).map((c) => (
                    <li key={c.span_id}>
                      <Link to="/traces/$traceId" params={{ traceId: c.trace_id }} search={{ span: c.span_id }} className="flex min-w-0 items-center gap-3 rounded-[3px] px-2.5 py-1.5 hover:bg-row-hover">
                        <span className="min-w-[86px] shrink-0 whitespace-nowrap text-faint">{clock(c.time)}</span>
                        <span className={c.failed ? 'size-1.5 shrink-0 rounded-full bg-error' : 'size-1.5 shrink-0 rounded-full bg-ok'} />
                        <span className="w-40 shrink-0 truncate font-sans text-muted-foreground">{c.service}</span>
                        <span className="min-w-0 flex-1 truncate">{c.operation || c.name} · {c.model}</span>
                        <span className="shrink-0 text-muted-foreground">{compact(c.input_tokens)} → {compact(c.output_tokens)}</span>
                        <span className="w-16 shrink-0 text-right">{duration(c.duration_ms)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Panel>
            </div>
          </>
        )}
      </div>
    </>
  )
}

/** No model calls yet: how to make them show, in the language most LLM apps are written in. */
function Instrument() {
  return (
    <Panel bodyClassName="grid gap-4 p-6">
      <Empty icon={<Bot className="size-5" />} title="No language-model calls in this range">
        Oriel reads the OpenTelemetry GenAI conventions from spans: the model, the tokens in and out, how long it took and whether it failed. Any instrumentation that follows them shows up here, with the trace each call belongs to.
      </Empty>
      <div className="mx-auto grid w-full max-w-2xl gap-3">
        <p className="text-[12.5px] text-muted-foreground">Python, with OpenAI: the official instrumentation, then the same exporter variables as any service (Settings, Connect data).</p>
        <CodeBlock code={'pip install opentelemetry-instrumentation-openai-v2\nopentelemetry-instrument python app.py'} />
        <p className="text-[12.5px] text-muted-foreground">OpenLIT and OpenLLMetry instrument Anthropic, OpenAI, Bedrock, LangChain, LlamaIndex and vector databases the same way, and report cost (gen_ai.usage.cost), which Oriel shows as reported.</p>
      </div>
    </Panel>
  )
}
