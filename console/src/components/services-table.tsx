import { useNavigate } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { type Column, DataTable, errorTone, Lamp, Sparkline, type Tone } from '@/components/kit'
import { useMetric } from '@/components/metric-chart'
import type { ServiceSummary } from '@/lib/api'
import { apdexOf, duration, percent, rate } from '@/lib/format'
import { LIGHT, zoneOf } from '@/lib/health'

type Range = { from: number; to: number }
/** How a service does, against its own Apdex target. */
export const zoneOfService = (s: ServiceSummary) => zoneOf('service', { errorRate: s.error_rate, p95: s.p95_ms }, s.apdex_threshold_ms)
const RANK = { bad: 0, warn: 1, ok: 2 }

/** Those that need a look first, then the busiest. */
export const worstFirst = (all: ServiceSummary[]) => [...all].sort((a, b) => RANK[zoneOfService(a).zone] - RANK[zoneOfService(b).zone] || b.calls - a.calls)

/** How all of them stand, for the title of a page: the light and the words. */
export function standing(all: ServiceSummary[]): { tone: Tone; words: string } | null {
  if (!all.length) return null
  const zones = all.map((s) => zoneOfService(s).zone)
  const n = zones.filter((z) => z !== 'ok').length
  return n ? { tone: zones.includes('bad') ? 'red' : 'amber', words: `${n} of ${all.length} ${n === 1 ? 'needs' : 'need'} a look` } : { tone: 'green', words: all.length === 1 ? 'Working' : `All ${all.length} working` }
}

/** Every service on a line of its own: its light, how much it is asked, and how it answers. `full` adds the other percentiles. */
export function ServicesTable({ services, range, full = false, empty }: { services: ServiceSummary[]; range: Range; full?: boolean; empty?: ReactNode }) {
  const navigate = useNavigate()
  const traffic = useMetric({ source: 'traces', measure: 'rate', group_by: 'service' }, range)
  // Services that only call out (a browser app) receive no requests: their trend is all their spans.
  const outgoing = useMetric({ source: 'traces', measure: 'rate', group_by: 'service', kind: 'all' }, range)
  // Both answers, or none: until the first is in, a service would show the calls it makes as the ones it gets.
  const trend = new Map((traffic.result.data && outgoing.result.data ? [...outgoing.series, ...traffic.series] : []).map((s) => [s.labels.service, s.values]))
  const time = (key: 'p50_ms' | 'p95_ms' | 'p99_ms'): Column<ServiceSummary> => ({
    key,
    header: key.slice(0, 3),
    align: 'right',
    cell: (s) => <span className={key === 'p95_ms' && s.p95_ms >= 4 * s.apdex_threshold_ms ? 'font-semibold text-error' : undefined}>{duration(s[key])}</span>,
    sort: (s) => s[key],
  })
  return (
    <DataTable
      rows={worstFirst(services)}
      rowKey={(s) => s.service}
      onRowClick={(s) => navigate({ to: '/services/$service', params: { service: s.service }, search: (now: Record<string, unknown>) => ({ range: now.range, from: now.from, to: now.to }) as never })}
      empty={empty}
      columns={[
        {
          key: 'service',
          header: 'Service',
          cell: (s) => {
            const { zone, reasons } = zoneOfService(s)
            return (
              <span className="flex min-w-0 items-center gap-3" title={reasons.join(', ') || undefined}>
                <Lamp tone={LIGHT[zone]} says={zone === 'ok' ? 'working' : 'needs a look'} />
                <span className="max-w-[32ch] truncate font-semibold">{s.service}</span>
              </span>
            )
          },
          sort: (s) => s.service,
        },
        { key: 'trend', header: 'Requests', width: '26%', cell: (s) => <Sparkline values={trend.get(s.service) ?? []} height={20} className="w-full max-w-44 min-w-20" /> },
        { key: 'rate', header: 'Rate', align: 'right', cell: (s) => rate(s.rate_per_second), sort: (s) => s.rate_per_second },
        { key: 'errors', header: 'Errors', align: 'right', cell: (s) => <span className={errorTone(s.error_rate)}>{percent(s.error_rate)}</span>, sort: (s) => s.error_rate },
        ...(full ? [time('p50_ms')] : []),
        time('p95_ms'),
        ...(full ? [time('p99_ms')] : []),
        { key: 'apdex', header: 'Apdex', align: 'right', cell: (s) => <span className={apdexOf(s.apdex).tone} title={`${apdexOf(s.apdex).rating}: target ${duration(s.apdex_threshold_ms)}`}>{apdexOf(s.apdex).text}</span>, sort: (s) => s.apdex ?? -1 },
      ]}
    />
  )
}
