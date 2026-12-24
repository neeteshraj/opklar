import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { TimeSeries } from '@/components/chart'
import { FilterBar, FilterMenu } from '@/components/filters'
import { GitBranch } from '@/components/icons'
import { ChartSkeleton, type Column, DataTable, Empty, ErrorBox, Lamp, Once, State, type Tone } from '@/components/kit'
import { useDeployMarkers, useMetric } from '@/components/metric-chart'
import { CodeBlock } from '@/components/setup'
import { PageBar } from '@/components/shell'
import { Beside, Facts, SideSheet } from '@/components/side-sheet'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { useApi } from '@/lib/api'
import { clock, compact, duration, moment, percent, roughly, when } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Side = { calls: number; errors: number; p95_ms: number | null }
type Verdict = 'worse' | 'watching' | 'same' | 'quiet' | 'better'
type Deployment = {
  service: string
  version: string
  at: string
  source: 'detected' | 'reported'
  /** The version before the last one, out again. */
  back?: true
  environment?: string
  commit_sha?: string
  url?: string
  description?: string
  before: Side | null
  after: Side | null
  /** Null for all but the newest 60. */
  verdict: { verdict: Verdict; errors: Verdict; latency: Verdict } | null
}

const MINUTE = 60_000
const HALF_HOUR = 30 * MINUTE
const DAY = 1440 * MINUTE

/** In the order in which they need someone. */
const VERDICT: Record<Verdict, { rank: number; tone: Tone; says: string }> = {
  worse: { rank: 0, tone: 'red', says: 'It made things worse' },
  watching: { rank: 1, tone: 'amber', says: 'Its first half hour is not over yet' },
  same: { rank: 2, tone: 'green', says: 'Nothing got worse or better' },
  quiet: { rank: 3, tone: 'grey', says: 'Too few requests to tell' },
  better: { rank: 4, tone: 'green', says: 'It made things better' },
}
const nameOf = (d: Deployment) => `${d.service} ${d.version}`
/** One version can go out twice: back again after another, or in two environments. */
const idOf = (d: Deployment) => `${nameOf(d)} ${d.environment ?? ''} ${d.at}`
const failed = (s: Side | null) => percent(s?.calls ? s.errors / s.calls : null)
const p95 = (s: Side | null) => duration(s?.p95_ms)
const worse = (v?: Verdict) => (v === 'worse' ? 'font-semibold text-error' : undefined)

/** How the deployments did, for the title of the page. */
function standing(all: Deployment[]): { tone: Tone; words: string } | null {
  if (!all.length) return null
  const count = (v: Verdict) => all.filter((d) => d.verdict?.verdict === v).length
  if (count('worse')) return { tone: 'red', words: `${count('worse')} of ${all.length} made things worse` }
  if (count('watching')) return { tone: 'amber', words: `${count('watching')} of ${all.length} being watched` }
  if (count('same') + count('better')) return { tone: 'green', words: all.length === 1 ? 'It made nothing worse' : 'None made things worse' }
  return { tone: 'grey', words: 'Too few requests to tell' }
}

/** What went out, and what its first half hour was like against the half hour before. */
export function DeploymentsPage() {
  const { service } = useSearch({ from: '/deployments' })
  const navigate = useNavigate({ from: '/deployments' })
  const range = useTimeRange('7d', '30d')
  const list = useApi<{ deployments: Deployment[] }>('/v1/deployments', { from: iso(range.from), to: iso(range.to) })
  const canAlert = useCan('alerts:write')
  const [opened, setOpened] = useState<string>()
  const all = list.data?.deployments ?? []
  const rows = service ? all.filter((d) => d.service === service) : all
  const open = rows.find((d) => idOf(d) === opened)
  const services = [...new Set(all.map((d) => d.service))].sort()
  const places = new Set(all.map((d) => d.environment)).size
  const stand = standing(rows)
  const sides = (key: 'errors' | 'latency', name: string, print: (s: Side | null) => string): Column<Deployment>[] => [
    { key: `${key} before`, header: `${name} before`, align: 'right', cell: (d) => print(d.before) },
    { key: `${key} after`, header: 'after', align: 'right', cell: (d) => <span className={worse(d.verdict?.[key])}>{print(d.after)}</span> },
  ]
  return (
    <>
      <PageBar title="Deployments" state={stand && <State tone={stand.tone}>{stand.words}</State>}>
        {canAlert && (
          <Button asChild variant="outline" size="sm">
            <Link to="/alerts" search={{ create: true, deploy: true, name: `A deployment${service ? ` of ${service}` : ''} made things worse`, query: { source: 'traces', measure: 'error_rate', ...(service && { service: [service] }) } }}>
              Alert on bad deployments
            </Link>
          </Button>
        )}
        <TimeRangePicker fallback="7d" max="30d" />
      </PageBar>
      <Beside className="gap-6" sheet={open && <Details key={idOf(open)} deployment={open} next={after(all, open)} range={range} onClose={() => setOpened(undefined)} />}>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          {(services.length > 1 || service) && (
            <FilterBar>
              <FilterMenu single label="Service" options={services.map((s) => ({ value: s, count: all.filter((d) => d.service === s).length }))} value={service ? [service] : []} onChange={(v) => navigate({ search: (s) => ({ ...s, service: v?.[0] }) })} />
            </FilterBar>
          )}
          {rows.length > 0 && <p className="text-sm text-muted-foreground @max-3xl:hidden">Each one's first half hour is held against the half hour before.</p>}
        </div>
        <Once of={[list]} rows={8}>
          {/* Without room for the numbers, how it went and when it was out are enough. The open one stays marked. */}
          <div className="[&_th:first-child]:w-full @4xl:[&_th:first-child]:w-2/5 @max-4xl:[&_:is(td,th):not(:nth-child(-n+2),:last-child)]:hidden [&_tr:has([data-open])>td]:bg-row-hover">
            <DataTable
              rows={rows}
              rowKey={idOf}
              onRowClick={(d) => setOpened(idOf(d) === opened ? undefined : idOf(d))}
              initialSort={{ key: 'at', desc: true }}
              empty={service && all.length ? <Empty icon={<GitBranch />} title={`No deployments of ${service} in this time`} /> : <HowTheyGetHere />}
              columns={[
                {
                  key: 'version',
                  header: 'Version',
                  cell: (d) => (
                    <span className="flex gap-3 py-2" data-open={idOf(d) === opened || undefined}>
                      <Lamp tone={d.verdict ? VERDICT[d.verdict.verdict].tone : 'grey'} className="mt-[5.5px]" />
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate font-semibold">{nameOf(d)}</span>
                        <span className="w-0 min-w-full truncate font-normal text-muted-foreground">{d.back ? 'Rolled back to this version' : (d.description ?? (d.source === 'detected' ? 'Found in its traces' : 'Reported by your pipeline'))}{places > 1 && d.environment && `, ${d.environment}`}</span>
                      </span>
                    </span>
                  ),
                  sort: nameOf,
                },
                { key: 'verdict', header: 'Verdict', cell: (d) => (d.verdict ? <span title={VERDICT[d.verdict.verdict].says}>{d.verdict.verdict}</span> : '–'), sort: (d) => VERDICT[d.verdict?.verdict ?? 'quiet'].rank },
                ...sides('errors', 'Failed', failed),
                ...sides('latency', 'p95', p95),
                { key: 'commit', header: 'Commit', cell: (d) => <Commit of={d} /> },
                { key: 'at', header: 'Out at', align: 'right', cell: (d) => <span title={clock(d.at)}>{when(d.at)}</span>, sort: (d) => d.at },
              ]}
            />
          </div>
        </Once>
      </Beside>
    </>
  )
}

/** The deployment of the same service that took its place. */
const after = (all: Deployment[], d: Deployment) => all.filter((o) => o.service === d.service && o.environment === d.environment && Date.parse(o.at) > Date.parse(d.at)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0]

function Commit({ of: { commit_sha, url } }: { of: Deployment }) {
  const sha = commit_sha && <code className="font-mono text-sm">{commit_sha.slice(0, 8)}</code>
  if (!url) return sha || '–'
  return <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="hover:text-foreground hover:underline">{sha || 'Open'}</a>
}

/** One deployment: what its first half hour looked like, in lines and in numbers. */
function Details({ deployment: d, next, range, onClose }: { deployment: Deployment; next?: Deployment; range: { from: number; to: number }; onClose: () => void }) {
  const at = Date.parse(d.at)
  // To the minute, so that it stays the same question while the half hour is not over.
  const around = { from: at - HALF_HOUR, to: Math.min(at + HALF_HOUR, Math.floor(Date.now() / MINUTE) * MINUTE) }
  // Profiles are kept for 15 days; a service that sends them has one from before and one from after.
  const profiled = useApi<{ services: { service: string }[] }>('/v1/profiles/types', { from: iso(Math.max(range.from, range.to - 15 * DAY + MINUTE)), to: iso(range.to) }).data?.services.some((s) => s.service === d.service)
  const judged = d.verdict && VERDICT[d.verdict.verdict]
  const failing = d.verdict?.errors === 'worse'
  const seen = !!(d.before?.calls || d.after?.calls)
  return (
    <SideSheet label="Deployment" title={nameOf(d)} note={judged ? <State tone={judged.tone}>{judged.says}</State> : 'Only the newest 60 are compared'} onClose={onClose}>
      {seen && failing && <Around measure="error_rate" label="Requests that failed" service={d.service} range={around} />}
      {seen && (d.verdict?.latency === 'worse' || !failing) && <Around measure="p95" label="How long it takes, p95" service={d.service} range={around} />}
      {seen && (
        <div className="-mx-3">
          <table className="cells num">
            <thead><tr><th>In half an hour</th><th className="text-right">Before</th><th className="text-right">{d.verdict?.verdict === 'watching' ? 'So far' : 'After'}</th></tr></thead>
            <tbody>
              <tr><td>Failed</td><td className="text-right">{failed(d.before)}</td><td className={cn('text-right', worse(d.verdict?.errors))}>{failed(d.after)}</td></tr>
              <tr><td>p95</td><td className="text-right">{p95(d.before)}</td><td className={cn('text-right', worse(d.verdict?.latency))}>{p95(d.after)}</td></tr>
              <tr><td>Requests</td><td className="text-right">{compact(d.before?.calls)}</td><td className="text-right">{compact(d.after?.calls)}</td></tr>
            </tbody>
          </table>
        </div>
      )}
      <Facts
        rows={[
          d.description && ['What', d.description],
          ['Out at', [moment(at), d.environment].filter(Boolean).join(', ')],
          next && ['Until', `${next.version} took its place after ${roughly(Date.parse(next.at) - at)}`],
          (d.commit_sha || d.url) && ['Commit', <Commit key="commit" of={d} />],
          d.source === 'detected' && ['Known from', 'its traces, where the version changed'],
        ]}
      />
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm"><Link to="/services/$service" params={{ service: d.service }} search={{ from: iso(around.from), to: iso(around.to) }}>Open the service</Link></Button>
        {profiled && <Button asChild variant="outline" size="sm"><Link to="/profiles" search={{ service: d.service, from: iso(at), to: iso(at + HALF_HOUR), base_from: iso(at - HALF_HOUR), base_to: iso(at) }}>Compare profiles</Link></Button>}
      </div>
    </SideSheet>
  )
}

/** One measure of a service while the version came out. The last value says nothing here: the table has those that count. */
function Around({ measure, label, service, range }: { measure: 'error_rate' | 'p95'; label: string; service: string; range: { from: number; to: number } }) {
  const m = useMetric({ source: 'traces', measure, service: [service] }, range)
  const markers = useDeployMarkers(range, [service])
  if (m.result.isLoading) return <ChartSkeleton height={180} />
  if (!m.series.length) return <ErrorBox error={m.result.error} />
  return <TimeSeries times={m.times} series={m.series} label={label} quiet height={180} format={(v) => m.format(v)} markers={markers} />
}

const HowTheyGetHere = () => (
  <>
    <Empty icon={<GitBranch />} title="No deployments in this time">
      They appear by themselves when a service names another <code className="font-mono text-sm">service.version</code> in its traces. To see the commit too, tell Opklar from your pipeline.
    </Empty>
    <div className="mx-auto -mt-8 w-full max-w-[46rem]">
      <CodeBlock
        code={`curl -X POST ${location.origin}/v1/deployments \\
  -H "x-api-key: $OPKLAR_QUERY_KEY" -H 'content-type: application/json' \\
  -d '{"service":"checkout","version":"'$VERSION'",
       "commit_sha":"'$GIT_SHA'","environment":"production"}'`}
      />
    </div>
  </>
)
