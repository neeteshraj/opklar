import { useNavigate, useSearch } from '@tanstack/react-router'
import { Search, Server } from '@/components/icons'
import { DataTable, Empty, ErrorBox, errorTone, Loading, Panel, ServiceName, Sparkline, Stat, StatStrip } from '@/components/kit'
import { useMetric } from '@/components/metric-chart'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Input } from '@/components/ui/input'
import { type ServiceSummary, useApi } from '@/lib/api'
import { compact, duration, percent, rate, apdexOf } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

export function ServicesPage() {
  const range = useTimeRange()
  const search = useSearch({ from: '/services' })
  const navigate = useNavigate({ from: '/services' })
  const { data, error, isLoading } = useApi<{ services: ServiceSummary[] }>('/v1/services', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const q = (search.q ?? '').toLowerCase()
  const all = data?.services ?? []
  const rows = all.filter((s) => s.service.toLowerCase().includes(q))
  const calls = all.reduce((n, s) => n + s.calls, 0)
  const errors = all.reduce((n, s) => n + s.errors, 0)
  const slowest = all.reduce<ServiceSummary | null>((m, s) => (!m || s.p99_ms > m.p99_ms ? s : m), null)
  // Trends per service: requests received (all spans for services that only call out), and p95.
  const traffic = useMetric({ source: 'traces', measure: 'rate', group_by: 'service' }, range)
  const outgoing = useMetric({ source: 'traces', measure: 'rate', group_by: 'service', kind: 'all' }, range)
  const latency = useMetric({ source: 'traces', measure: 'p95', group_by: 'service' }, range)
  const latencyAll = useMetric({ source: 'traces', measure: 'p95', group_by: 'service', kind: 'all' }, range)
  const trafficOf = new Map([...outgoing.series, ...traffic.series].map((t) => [t.labels.service, t.values]))
  const latencyOf = new Map([...latencyAll.series, ...latency.series].map((t) => [t.labels.service, t.values]))

  return (
    <>
      <PageBar title="Services">
        <TimeRangePicker />
      </PageBar>
      <div className="flex flex-col gap-3 p-4">
        <ErrorBox error={error} />
        <StatStrip loading={isLoading}>
          <Stat label="Services" value={all.length} />
          <Stat label="Requests" value={compact(calls)} hint={rate(calls / ((range.to - range.from) / 1000))} />
          <Stat label="Error rate" value={percent(calls ? errors / calls : 0)} tone={calls && errors / calls >= 0.05 ? 'error' : calls && errors / calls >= 0.01 ? 'warn' : undefined} hint={`${compact(errors)} failed`} />
          <Stat label="Slowest p99" value={slowest ? duration(slowest.p99_ms) : '–'} hint={slowest?.service} />
        </StatStrip>
        <Panel
          title={isLoading ? 'Services' : `${rows.length} service${rows.length === 1 ? '' : 's'}`}
          actions={
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-faint" />
              <Input
                value={search.q ?? ''}
                onChange={(e) => navigate({ search: (s) => ({ ...s, q: e.target.value || undefined }), replace: true })}
                placeholder="Filter services"
                aria-label="Filter services"
                className="h-7 w-56 rounded-md pl-7 text-[12px]"
              />
            </div>
          }
        >
          {isLoading ? (
            <Loading />
          ) : (
            <DataTable
              rows={rows}
              rowKey={(s) => s.service}
              onRowClick={(s) => navigate({ to: '/services/$service', params: { service: s.service }, search: (prev) => ({ range: prev.range, from: prev.from, to: prev.to }) })}
              initialSort={{ key: 'calls', desc: true }}
              empty={
                <Empty icon={<Server className="size-5" />} title={q ? 'No service matches' : 'No traces in this time range'}>
                  {!q && 'Send OpenTelemetry traces to /v1/traces on the ingestion API, or run make demo.'}
                </Empty>
              }
              columns={[
                {
                  key: 'health',
                  header: '',
                  cell: (s) => <span className={cn('block size-2 rounded-full', s.error_rate >= 0.05 ? 'bg-error' : s.error_rate >= 0.01 ? 'bg-warn' : 'bg-ok')} title={`${percent(s.error_rate)} of requests fail`} />,
                  sort: (s) => s.error_rate,
                },
                { key: 'service', header: 'Service', cell: (s) => <ServiceName name={s.service} className="font-medium" />, sort: (s) => s.service },
                { key: 'traffic', header: 'Traffic', cell: (s) => <Sparkline values={trafficOf.get(s.service) ?? []} height={20} className="w-24" /> },
                { key: 'latency', header: 'Latency', cell: (s) => <Sparkline values={latencyOf.get(s.service) ?? []} height={20} color="var(--s3)" className="w-24" /> },
                { key: 'p50', header: 'p50', align: 'right', cell: (s) => duration(s.p50_ms), sort: (s) => s.p50_ms },
                { key: 'p95', header: 'p95', align: 'right', cell: (s) => duration(s.p95_ms), sort: (s) => s.p95_ms },
                { key: 'p99', header: 'p99', align: 'right', cell: (s) => duration(s.p99_ms), sort: (s) => s.p99_ms },
                { key: 'apdex', header: 'Apdex', align: 'right', cell: (s) => <span className={apdexOf(s.apdex).tone} title={`${apdexOf(s.apdex).rating}, T = ${duration(s.apdex_threshold_ms)}`}>{apdexOf(s.apdex).text}</span>, sort: (s) => s.apdex ?? -1 },
                { key: 'errors', header: 'Error rate', align: 'right', cell: (s) => <span className={cn(errorTone(s.error_rate))}>{percent(s.error_rate)}</span>, sort: (s) => s.error_rate },
                { key: 'rate', header: 'Throughput', align: 'right', cell: (s) => rate(s.rate_per_second), sort: (s) => s.rate_per_second },
                { key: 'calls', header: 'Requests', align: 'right', cell: (s) => compact(s.calls), sort: (s) => s.calls },
              ]}
            />
          )}
        </Panel>
      </div>
    </>
  )
}
