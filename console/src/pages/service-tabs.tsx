// The service page's per-release, logs and exceptions tabs.
import { Link, useNavigate } from '@tanstack/react-router'
import { Bug, GitBranch, ScrollText } from '@/components/icons'
import { MetricChart } from '@/components/metric-chart'
import { DataTable, Delta, Empty, ErrorBox, errorTone, Loading, Panel } from '@/components/kit'
import { type ExceptionGroup, type LogPage, useApi } from '@/lib/api'
import { ago, clock, compact, duration, LEVEL_COLOR, percent } from '@/lib/format'
import { iso } from '@/lib/time'

type Range = { from: number; to: number }
type Version = {
  version: string
  calls: number
  share: number
  errors: number
  error_rate: number
  p50_ms: number
  p95_ms: number
  p99_ms: number
  first_seen: string
  last_seen: string
}

/** Each release side by side, held against the one carrying most traffic: how a canary is judged. */
export function VersionsTab({ service, range }: { service: string; range: Range }) {
  const { data, error, isLoading } = useApi<{ versions: Version[] }>(`/v1/services/${encodeURIComponent(service)}/versions`, { from: iso(range.from), to: iso(range.to) })
  if (isLoading) return <Loading />
  if (error) return <ErrorBox error={error} />
  const versions = data?.versions ?? []
  const base = versions.reduce<Version | undefined>((b, v) => (!b || v.calls > b.calls ? v : b), undefined)
  const against = (v: Version, now: number, before: number | undefined, better: 'up' | 'down') =>
    v === base || before === undefined ? null : <Delta now={now} before={before} better={better} />
  return (
    <Panel
      title={<span className="inline-flex items-center gap-2"><GitBranch className="size-3.5 text-faint" />Versions</span>}
      actions={base && versions.length > 1 && <span className="text-[11.5px] text-faint">compared with {base.version || 'unversioned'}, the version taking most traffic</span>}
      bodyClassName="p-1"
    >
      <DataTable
        rows={versions}
        rowKey={(v) => v.version}
        empty={<Empty icon={<GitBranch className="size-5" />} title="No releases seen">Set service.version on the service's resource to compare releases.</Empty>}
        columns={[
          {
            key: 'version',
            header: 'Version',
            cell: (v) => (
              <span className="num">
                {v.version || <span className="text-faint">not set</span>}
                {v === base && versions.length > 1 && <span className="ml-2 rounded-[3px] bg-secondary px-1 text-[10.5px] text-muted-foreground">baseline</span>}
              </span>
            ),
            sort: (v) => v.version,
          },
          {
            key: 'share',
            header: 'Traffic',
            cell: (v) => (
              <span className="flex items-center gap-2">
                <span className="h-1.5 w-20 overflow-hidden rounded-full bg-secondary">
                  <span className="block h-full bg-primary/70" style={{ width: `${v.share * 100}%` }} />
                </span>
                <span className="num text-muted-foreground">{percent(v.share)}</span>
              </span>
            ),
            sort: (v) => v.share,
          },
          { key: 'calls', header: 'Requests', cell: (v) => <span className="num">{compact(v.calls)}</span>, sort: (v) => v.calls, align: 'right' },
          {
            key: 'error_rate',
            header: 'Error rate',
            cell: (v) => (
              <span className="inline-flex items-center gap-1.5">
                <span className={`num ${errorTone(v.error_rate)}`}>{percent(v.error_rate)}</span>
                {against(v, v.error_rate, base?.error_rate, 'down')}
              </span>
            ),
            sort: (v) => v.error_rate,
            align: 'right',
          },
          ...(['p50_ms', 'p95_ms', 'p99_ms'] as const).map((k) => ({
            key: k,
            header: k.slice(0, 3),
            cell: (v: Version) => (
              <span className="inline-flex items-center gap-1.5">
                <span className="num">{duration(v[k])}</span>
                {against(v, v[k], base?.[k], 'down')}
              </span>
            ),
            sort: (v: Version) => v[k],
            align: 'right' as const,
          })),
          { key: 'first', header: 'First seen', cell: (v) => <span className="text-muted-foreground">{ago(v.first_seen)}</span>, sort: (v) => v.first_seen, align: 'right' },
          { key: 'last', header: 'Last seen', cell: (v) => <span className="text-muted-foreground">{ago(v.last_seen)}</span>, sort: (v) => v.last_seen, align: 'right' },
        ]}
      />
    </Panel>
  )
}

/** Log volume by level, and the latest warnings and errors, for one service. */
export function LogsTab({ service, range }: { service: string; range: Range }) {
  const logs = useApi<LogPage>('/v1/logs', { from: iso(range.from), to: iso(range.to), service: [service], level: ['warn', 'error', 'fatal'], limit: 50 }, { refetchInterval: 30_000 })
  const lines = logs.data?.logs ?? []
  return (
    <div className="grid gap-3">
      <Panel title="Logs by level" bodyClassName="p-3">
        <MetricChart query={{ source: 'logs', measure: 'count', service: [service], group_by: 'level' }} range={range} height={170} empty="This service sent no logs in this time range." />
      </Panel>
      <Panel
        title="Latest warnings and errors"
        actions={
          <Link to="/logs" search={{ service: [service] }} className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground hover:text-foreground">
            <ScrollText className="size-3.5" /> All logs
          </Link>
        }
        bodyClassName="p-0"
      >
        {logs.isLoading ? (
          <Loading />
        ) : logs.error ? (
          <ErrorBox error={logs.error} />
        ) : !lines.length ? (
          <Empty title="No warnings or errors">Nothing above info level in this time range.</Empty>
        ) : (
          <ul className="divide-y divide-border/50 text-[12px]">
            {lines.map((l) => (
              <li key={l.id} className="flex items-baseline gap-3 px-3 py-1.5">
                <span className="num shrink-0 text-faint">{clock(l.timestamp)}</span>
                <span className="w-11 shrink-0 text-[11px] font-medium uppercase" style={{ color: LEVEL_COLOR[l.level] }}>
                  {l.level}
                </span>
                <span className="num min-w-0 flex-1 truncate" title={l.body}>
                  {l.body}
                </span>
                {l.trace_id && (
                  <Link to="/traces/$traceId" params={{ traceId: l.trace_id }} search={{ span: l.span_id || undefined }} className="shrink-0 text-[11px] text-primary hover:underline">
                    trace
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}

/** The exception groups this service raised, worst first. */
export function ExceptionsTab({ service, range }: { service: string; range: Range }) {
  const navigate = useNavigate()
  const list = useApi<{ groups: ExceptionGroup[] }>('/v1/exceptions', { from: iso(range.from), to: iso(range.to), service: [service], status: 'open' }, { refetchInterval: 30_000 })
  return (
    <div className="grid gap-3">
      <Panel title="Exceptions over time" bodyClassName="p-3">
        <MetricChart query={{ source: 'exceptions', measure: 'count', service: [service], group_by: 'type' }} range={range} height={170} empty="This service raised no exceptions in this time range." />
      </Panel>
      <Panel
        title={<span className="inline-flex items-center gap-2"><Bug className="size-3.5 text-faint" />Open exception groups</span>}
        actions={
          <Link to="/exceptions" search={{ service: [service] }} className="text-[11.5px] text-muted-foreground hover:text-foreground">
            All exceptions →
          </Link>
        }
        bodyClassName="p-1"
      >
        {list.isLoading ? (
          <Loading />
        ) : (
          <DataTable
            rows={list.data?.groups ?? []}
            rowKey={(g) => g.fingerprint}
            onRowClick={(g) => navigate({ to: '/exceptions/$fingerprint', params: { fingerprint: g.fingerprint } })}
            initialSort={{ key: 'events', desc: true }}
            empty={<Empty icon={<Bug className="size-5" />} title="No open exceptions">Nothing unresolved in this time range.</Empty>}
            columns={[
              {
                key: 'type',
                header: 'Exception',
                cell: (g) => (
                  <span className="block max-w-[560px]">
                    <span className="font-medium text-error">{g.type}</span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">{g.message}</span>
                  </span>
                ),
                sort: (g) => g.type,
              },
              { key: 'events', header: 'Events', cell: (g) => <span className="num">{compact(g.events)}</span>, sort: (g) => g.events, align: 'right' },
              { key: 'users', header: 'Users', cell: (g) => <span className="num text-muted-foreground">{compact(g.users)}</span>, sort: (g) => g.users, align: 'right' },
              { key: 'first', header: 'First seen', cell: (g) => <span className="text-muted-foreground">{ago(g.first_seen)}</span>, sort: (g) => g.first_seen, align: 'right' },
              { key: 'last', header: 'Last seen', cell: (g) => <span className="text-muted-foreground">{ago(g.last_seen)}</span>, sort: (g) => g.last_seen, align: 'right' },
            ]}
          />
        )}
      </Panel>
    </div>
  )
}
