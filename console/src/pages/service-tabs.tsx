// The service page's per-release, logs and exceptions tabs.
import { Link, useNavigate } from '@tanstack/react-router'
import { GitBranch } from '@/components/icons'
import { type Column, DataTable, Delta, Empty, errorTone, Meter, More, Once, Panel } from '@/components/kit'
import { LogRows } from '@/components/log-rows'
import { MetricChart } from '@/components/metric-chart'
import { type ExceptionGroup, type LogPage, useApi } from '@/lib/api'
import { ago, compact, duration, percent } from '@/lib/format'
import { iso } from '@/lib/time'

type Range = { from: number; to: number }
type Version = { version: string; calls: number; share: number; errors: number; error_rate: number; p50_ms: number; p95_ms: number; p99_ms: number; first_seen: string; last_seen: string }

/** Each release side by side, held against the one carrying most traffic: how a canary is judged. */
export function VersionsTab({ service, range }: { service: string; range: Range }) {
  const answer = useApi<{ versions: Version[] }>(`/v1/services/${encodeURIComponent(service)}/versions`, { from: iso(range.from), to: iso(range.to) })
  const versions = answer.data?.versions ?? []
  const base = versions.reduce<Version | undefined>((b, v) => (!b || v.calls > b.calls ? v : b), undefined)
  const several = versions.length > 1
  const compared = (key: 'error_rate' | 'p50_ms' | 'p95_ms' | 'p99_ms', header: string, print: (v: number) => string, words: [string, string]): Column<Version> => ({
    key,
    header,
    align: 'right',
    cell: (v) => (
      <span className="inline-grid justify-items-end py-1 leading-tight">
        <span className={key === 'error_rate' ? errorTone(v.error_rate) : undefined}>{print(v[key])}</span>
        {base && v !== base && <Delta now={v[key]} before={base[key]} better="down" words={words} />}
      </span>
    ),
    sort: (v) => v[key],
  })
  return (
    <Once of={[answer]}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {base && several && <p className="text-muted-foreground">Compared with {base.version || 'the one without a version'}, which takes most of the traffic.</p>}
        <DataTable
          rows={versions}
          rowKey={(v) => v.version}
          empty={<Empty icon={<GitBranch />} title="No versions seen">Set service.version on the service's resource, and each release is compared here with the one before.</Empty>}
          columns={[
            { key: 'version', header: 'Version', cell: (v) => v.version || 'not set', sort: (v) => v.version },
            { key: 'share', header: 'Traffic', cell: (v) => <span className="flex items-center gap-3"><Meter value={v.share} className="w-24" /><span className="num">{percent(v.share)}</span></span>, sort: (v) => v.share },
            { key: 'calls', header: 'Requests', cell: (v) => compact(v.calls), sort: (v) => v.calls, align: 'right' },
            compared('error_rate', 'Errors', percent, ['more', 'less']),
            compared('p50_ms', 'p50', duration, ['slower', 'faster']),
            compared('p95_ms', 'p95', duration, ['slower', 'faster']),
            compared('p99_ms', 'p99', duration, ['slower', 'faster']),
            { key: 'first', header: 'First seen', cell: (v) => ago(v.first_seen), sort: (v) => v.first_seen, align: 'right' },
            { key: 'last', header: 'Last seen', cell: (v) => ago(v.last_seen), sort: (v) => v.last_seen, align: 'right' },
          ]}
        />
      </div>
    </Once>
  )
}

/** Log volume by level, and the latest warnings and errors, for one service. */
export function LogsTab({ service, range }: { service: string; range: Range }) {
  const logs = useApi<LogPage>('/v1/logs', { from: iso(range.from), to: iso(range.to), service: [service], level: ['warn', 'error', 'fatal'], limit: 50 }, { refetchInterval: 30_000 })
  const lines = logs.data?.logs ?? []
  return (
    <>
      <Panel title="How much it writes, by level">
        <MetricChart view="bar" query={{ source: 'logs', measure: 'count', service: [service], group_by: 'level' }} range={range} height={170} empty="This service sent no logs in this range." />
      </Panel>
      <Panel title="Latest warnings and errors" actions={<More to="/logs" search={{ service: [service] }}>All its logs</More>}>
        <Once of={[logs]}>
          {lines.length ? (
            <LogRows lines={lines} end={(l) => l.trace_id && <Link to="/traces/$traceId" params={{ traceId: l.trace_id }} search={{ span: l.span_id || undefined }} className="text-xs text-muted-foreground underline decoration-faint underline-offset-3 hover:text-foreground">Trace</Link>} />
          ) : (
            <Empty slim title="No warnings or errors">Nothing above info in this range.</Empty>
          )}
        </Once>
      </Panel>
    </>
  )
}

/** The exception groups this service raised, worst first. */
export function ExceptionsTab({ service, range }: { service: string; range: Range }) {
  const navigate = useNavigate()
  const list = useApi<{ groups: ExceptionGroup[] }>('/v1/exceptions', { from: iso(range.from), to: iso(range.to), service: [service], status: 'open' }, { refetchInterval: 30_000 })
  return (
    <>
      <Panel title="How often, by type">
        <MetricChart view="bar" query={{ source: 'exceptions', measure: 'count', service: [service], group_by: 'type' }} range={range} height={170} empty="This service raised no exceptions in this range." />
      </Panel>
      <Panel title="Not solved yet" actions={<More to="/exceptions" search={{ service: [service] }}>All its exceptions</More>}>
        <Once of={[list]}>
          <DataTable
            rows={list.data?.groups ?? []}
            rowKey={(g) => g.fingerprint}
            onRowClick={(g) => navigate({ to: '/exceptions/$fingerprint', params: { fingerprint: g.fingerprint } })}
            initialSort={{ key: 'events', desc: true }}
            empty={<Empty slim title="No open exceptions">Nothing is left to solve in this range.</Empty>}
            columns={[
              {
                key: 'type',
                header: 'Exception',
                cell: (g) => (
                  <span className="block max-w-[64ch] py-2">
                    <span className="block truncate font-semibold">{g.type}</span>
                    <span className="block truncate text-sm font-normal text-muted-foreground" title={g.message}>{g.message}</span>
                  </span>
                ),
                sort: (g) => g.type,
              },
              { key: 'events', header: 'Times', cell: (g) => compact(g.events), sort: (g) => g.events, align: 'right' },
              { key: 'users', header: 'People', cell: (g) => compact(g.users), sort: (g) => g.users, align: 'right' },
              { key: 'first', header: 'First seen', cell: (g) => ago(g.first_seen), sort: (g) => g.first_seen, align: 'right' },
              { key: 'last', header: 'Last seen', cell: (g) => ago(g.last_seen), sort: (g) => g.last_seen, align: 'right' },
            ]}
          />
        </Once>
      </Panel>
    </>
  )
}
