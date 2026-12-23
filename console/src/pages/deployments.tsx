import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { BellRing, GitBranch, Zap } from '@/components/icons'
import { type Column, DataTable, Empty, ErrorBox, Loading, Panel, ServiceName } from '@/components/kit'
import { CodeBlock } from '@/components/setup'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useApi } from '@/lib/api'
import { ago, clock, duration, percent } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type Side = { calls: number; errors: number; p95_ms: number | null }
type Verdict = 'watching' | 'quiet' | 'worse' | 'better' | 'same'
type Deployment = {
  service: string
  version: string
  at: string
  source: 'detected' | 'reported'
  environment?: string
  commit_sha?: string
  url?: string
  description?: string
  before: Side | null
  after: Side | null
  verdict: { verdict: Verdict; errors: Verdict; latency: Verdict } | null
}

const VERDICT: Record<Verdict, { label: string; tone: string }> = {
  watching: { label: 'Watching', tone: 'bg-secondary text-muted-foreground' },
  quiet: { label: 'Too little traffic', tone: 'bg-secondary text-faint' },
  worse: { label: 'Worse', tone: 'bg-error/12 text-error' },
  better: { label: 'Better', tone: 'bg-ok/12 text-ok' },
  same: { label: 'No change', tone: 'bg-secondary text-muted-foreground' },
}
const TONE: Partial<Record<Verdict, string>> = { worse: 'text-error', better: 'text-ok' }
const rate = (s: Side | null) => (s && s.calls ? s.errors / s.calls : null)

/** "1.2% → 4.8%": before and after, the after coloured by whether it got worse or better. */
function BeforeAfter({ before, after, judged }: { before: string; after: string; judged?: Verdict }) {
  return (
    <span className="num whitespace-nowrap">
      <span className="text-muted-foreground">{before}</span>
      <span className="text-faint"> → </span>
      <span className={cn(judged && TONE[judged])}>{after}</span>
    </span>
  )
}

export function DeploymentsPage() {
  const search = useSearch({ from: '/deployments' })
  const navigate = useNavigate({ from: '/deployments' })
  const range = useTimeRange('7d', '30d')
  const { data, error, isLoading } = useApi<{ deployments: Deployment[] }>('/v1/deployments', { from: iso(range.from), to: iso(range.to) })
  const all = data?.deployments ?? []
  const services = [...new Set(all.map((d) => d.service))].sort()
  const rows = search.service ? all.filter((d) => d.service === search.service) : all
  const worse = rows.filter((d) => d.verdict?.verdict === 'worse').length
  // Services that sent profiles (kept 15 days): their deploys link to the profile before and after.
  const profiled = new Set(
    (useApi<{ services: { service: string }[] }>('/v1/profiles/types', { from: iso(Math.max(range.from, range.to - 15 * 86_400_000 + 60_000)), to: iso(range.to) }).data?.services ?? []).map((s) => s.service),
  )
  const HALF_HOUR = 30 * 60_000

  const columns: Column<Deployment>[] = [
    {
      key: 'when',
      header: 'When',
      cell: (d) => (
        <span className="grid">
          <span className="num">{clock(d.at)}</span>
          <span className="text-[11.5px] text-faint">{ago(d.at)}</span>
        </span>
      ),
      sort: (d) => d.at,
      width: '170px',
    },
    {
      key: 'service',
      header: 'Service and version',
      cell: (d) => (
        <span className="grid min-w-0 gap-0.5">
          <Link to="/services/$service" params={{ service: d.service }} search={{}} className="hover:underline">
            <ServiceName name={d.service} />
          </Link>
          <span className="flex min-w-0 items-center gap-2 text-[12px]">
            <span className="num truncate text-muted-foreground">{d.version}</span>
            {profiled.has(d.service) && (
              <Link
                to="/profiles"
                search={{ service: d.service, from: iso(Date.parse(d.at)), to: iso(Date.parse(d.at) + HALF_HOUR), base_from: iso(Date.parse(d.at) - HALF_HOUR), base_to: iso(Date.parse(d.at)) }}
                className="inline-flex shrink-0 items-center gap-1 text-faint hover:text-foreground"
                title="The half hour after this deploy against the half hour before, function by function"
              >
                <Zap className="size-3" /> Compare profiles
              </Link>
            )}
          </span>
        </span>
      ),
      sort: (d) => d.service,
    },
    {
      key: 'source',
      header: 'From',
      cell: (d) =>
        d.source === 'reported' ? (
          <span className="grid min-w-0 gap-0.5 text-[12px]">
            <span>
              CI{d.environment && <span className="text-muted-foreground"> · {d.environment}</span>}
            </span>
            {(d.commit_sha || d.url) && (
              <span className="num truncate text-faint">
                {d.url ? (
                  <a href={d.url} target="_blank" rel="noopener noreferrer" className="hover:text-foreground hover:underline">
                    {d.commit_sha ? d.commit_sha.slice(0, 8) : 'link'}
                  </a>
                ) : (
                  d.commit_sha?.slice(0, 8)
                )}
                {d.description && ` · ${d.description}`}
              </span>
            )}
          </span>
        ) : (
          <span className="text-[12px] text-muted-foreground" title="A new service.version seen in its spans">Seen in traces</span>
        ),
      width: '200px',
    },
    {
      key: 'verdict',
      header: 'First half hour',
      cell: (d) => (d.verdict ? <span className={cn('rounded-full px-2 py-0.5 text-[11.5px] font-medium', VERDICT[d.verdict.verdict].tone)}>{VERDICT[d.verdict.verdict].label}</span> : <span className="text-faint">–</span>),
      sort: (d) => ({ worse: 0, watching: 1, same: 2, quiet: 3, better: 4 })[d.verdict?.verdict ?? 'quiet'],
      width: '150px',
    },
    {
      key: 'errors',
      header: 'Error rate',
      cell: (d) => (d.before && d.after ? <BeforeAfter before={percent(rate(d.before))} after={percent(rate(d.after))} judged={d.verdict?.errors} /> : <span className="text-faint">–</span>),
      align: 'right',
      width: '160px',
    },
    {
      key: 'p95',
      header: 'p95',
      cell: (d) => (d.before && d.after ? <BeforeAfter before={duration(d.before.p95_ms)} after={duration(d.after.p95_ms)} judged={d.verdict?.latency} /> : <span className="text-faint">–</span>),
      align: 'right',
      width: '170px',
    },
    { key: 'calls', header: 'Calls after', cell: (d) => <span className="num text-muted-foreground">{d.after?.calls ?? '–'}</span>, align: 'right', width: '100px' },
  ]

  return (
    <>
      <PageBar title="Deployments">
        <TimeRangePicker fallback="7d" max="30d" />
      </PageBar>
      <div className="grid gap-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          {services.length > 1 && (
            <Select value={search.service ?? 'all'} onValueChange={(v) => navigate({ search: (s) => ({ ...s, service: v === 'all' ? undefined : v }) })}>
              <SelectTrigger size="sm" className="h-7 w-56 text-[12px]" aria-label="Service">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-[12.5px]">All services</SelectItem>
                {services.map((s) => (
                  <SelectItem key={s} value={s} className="text-[12.5px]">{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {worse > 0 && <span className="rounded-full bg-error/12 px-2.5 py-0.5 text-[12px] font-medium text-error">{worse} made things worse</span>}
          <span className="ml-auto text-[12px] text-muted-foreground">Each deploy&apos;s first half hour against the half hour before: error rate and p95 of the requests the service received.</span>
          <Link
            to="/alerts"
            search={{ create: true, deploy: true, name: `A deploy${search.service ? ` of ${search.service}` : ''} made things worse`, query: { source: 'traces', measure: 'error_rate', ...(search.service ? { service: [search.service] } : {}) } }}
            className="inline-flex shrink-0 items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground"
          >
            <BellRing className="size-3" /> Alert on bad deploys
          </Link>
        </div>
        <ErrorBox error={error} />
        <Panel bodyClassName="p-0">
          {isLoading ? (
            <Loading rows={6} />
          ) : (
            <DataTable
              rows={rows}
              columns={columns}
              rowKey={(d) => `${d.service}${d.version}`}
              initialSort={{ key: 'when', desc: true }}
              empty={
                <Empty icon={<GitBranch className="size-5" />} title="No deploys in this period">
                  Deploys appear on their own when a service reports a new service.version in its traces. To add the commit and a link, tell Opklar from your pipeline:
                  <div className="mt-3 text-left">
                    <CodeBlock
                      code={`curl -X POST ${location.origin}/v1/deployments \\
  -H "x-api-key: $ORIEL_QUERY_KEY" -H 'content-type: application/json' \\
  -d '{"service":"checkout","version":"'$VERSION'","commit_sha":"'$GIT_SHA'","environment":"production"}'`}
                    />
                  </div>
                </Empty>
              }
            />
          )}
        </Panel>
      </div>
    </>
  )
}
