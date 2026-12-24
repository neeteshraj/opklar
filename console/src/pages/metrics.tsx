import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Fragment, useEffect, useRef, useState } from 'react'
import { SearchField } from '@/components/filters'
import { LineChart } from '@/components/icons'
import { Empty, ErrorBox, Lamp, Once, Sparkline, State } from '@/components/kit'
import { AREAS, areaOf, isFiring, isSilent, type MetricRule, nameNow, reporterOf, toneOf, trendOf, unitInWords } from '@/components/metric-words'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { type AlertRule, type MetricInfo, type MetricResult, useApi } from '@/lib/api'
import { ago } from '@/lib/format'
import { requestOf } from '@/lib/query'
import { iso, type TimeSearch } from '@/lib/time'
import { cn } from '@/lib/utils'
import { MetricPage } from './metric'

/** All metrics, or with `?metric=` one of them. */
export function MetricsPage() {
  const { metric, range: preset, from, to } = useSearch({ from: '/metrics' })
  const navigate = useNavigate({ from: '/metrics' })
  const range = useTimeRange()
  // Kept here, so that what one looked for is still there on the way back from a metric.
  const [wanted, setWanted] = useState('')
  const catalogue = useApi<{ metrics: MetricInfo[] }>('/v1/metrics')
  const alerts = useApi<{ rules: AlertRule[] }>('/v1/alerts', {}, { refetchInterval: 30_000 })
  const all = catalogue.data?.metrics ?? []
  const rulesOf = (m: MetricInfo) => (alerts.data?.rules ?? []).filter((r): r is MetricRule => r.enabled && r.query.source === 'metrics' && nameNow(r.query.metric) === m.metric)
  const time = { range: preset, from, to }
  const back = () => navigate({ search: time })

  const one = all.find((m) => m.metric === nameNow(metric))
  if (one) return <MetricPage key={one.metric} info={one} rules={alerts.data && rulesOf(one)} noRules={alerts.error} back={back} />
  if (metric)
    return (
      <>
        <PageBar title={metric} back={back}><TimeRangePicker /></PageBar>
        <div className="page">
          <Once of={[catalogue]} rows={8}>
            <Empty icon={<LineChart />} title="No metric by that name">Nothing has reported it in the last 30 days.</Empty>
          </Once>
        </div>
      </>
    )

  const words = wanted.toLowerCase().split(/\s+/)
  const rows = all
    .filter((m) => words.every((w) => `${m.metric} ${areaOf(m.metric)} ${m.description}`.toLowerCase().includes(w)))
    .map((info) => ({ info, rule: rulesOf(info).find(isFiring) }))
  // What fires comes first, and opens on what its rule looks at.
  const groups = ['Needs a look', ...AREAS].map((name, i) => ({ name, rows: rows.filter((r) => (r.rule ? i === 0 : areaOf(r.info.metric) === name)) })).filter((g) => g.rows.length)
  const searchOf = ({ info, rule }: Row): Target => ({ ...time, metric: info.metric, agg: rule?.query.agg, group_by: rule?.query.group_by, where: rule?.query.where })

  const alarming = all.flatMap((m) => rulesOf(m).find(isFiring) ?? [])
  const reporting = all.filter((m) => !isSilent(m)).length
  // Not green before it is known whether an alert fires.
  const tone = alarming.some((r) => toneOf(r) === 'red') ? 'red' : alarming.length ? 'amber' : alerts.data && reporting === all.length ? 'green' : 'grey'
  return (
    <>
      <PageBar title="Metrics" state={all.length > 0 && <State tone={tone}>{reporting === all.length ? `All ${all.length}` : `${reporting} of ${all.length}`} reporting{alarming.length > 0 && `, ${alarming.length} ${alarming.length === 1 ? 'needs' : 'need'} a look`}</State>}>
        <SearchField value={wanted} onChange={setWanted} placeholder="Find a metric" onKeyDown={(e) => e.key === 'Enter' && groups[0] && navigate({ search: searchOf(groups[0].rows[0]!) })} />
        <TimeRangePicker />
      </PageBar>
      <div className="page">
        <ErrorBox error={alerts.error} />
        <Once of={[catalogue]} rows={12}>
          {!groups.length ? (
            all.length ? <Empty icon={<LineChart />} title="No metric by that name" /> : <Empty icon={<LineChart />} title="No metrics yet">Send OTLP metrics to /v1/metrics on the ingestion API, over HTTP or gRPC. Gauges, sums, histograms and summaries are all kept.</Empty>
          ) : (
            <div className="scrollbar-thin -mx-3 overflow-x-auto">
              <table className="cells table-fixed">
                <thead>
                  <tr>
                    <th className="w-[64%] sm:w-[40%]">Metric</th>
                    <th className="w-[36%] sm:w-[20%]">{range.preset ? range.label : 'This range'}</th>
                    <th className="w-[14%] max-sm:hidden">Unit</th>
                    <th className="w-[26%] max-sm:hidden">Reported by</th>
                  </tr>
                </thead>
                {groups.map((g, i) => (
                  <Fragment key={g.name}>
                    <tbody>
                      <tr className="after:content-none!">
                        <th scope="rowgroup" colSpan={4} className={cn('pb-1 align-bottom text-lg font-semibold tracking-[-0.012em] text-foreground', i ? 'h-[4.5rem]' : 'h-14')}>
                          {g.name} <span className="num pl-1 text-base font-normal tracking-normal text-muted-foreground">{g.rows.length}</span>
                        </th>
                      </tr>
                      {g.rows.map((r) => <MetricRow key={r.info.metric} {...r} range={range} search={searchOf(r)} />)}
                    </tbody>
                  </Fragment>
                ))}
              </table>
            </div>
          )}
        </Once>
      </div>
    </>
  )
}

type Row = { info: MetricInfo; rule?: MetricRule }
/** The page of a metric, as an address. */
type Target = TimeSearch & { metric: string; agg?: string; group_by?: string[]; where?: string[] }
const STEP = 5 * 60_000

/** One metric: its name, how it went, what it is counted in and who reports it. One that fires shows the line its rule minds. */
function MetricRow({ info, rule, range, search }: Row & { range: { from: number; to: number }; search: Target }) {
  const navigate = useNavigate({ from: '/metrics' })
  const open = () => navigate({ search })
  const row = useRef<HTMLTableRowElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const watch = new IntersectionObserver(([e]) => e!.isIntersecting && setSeen(true))
    watch.observe(row.current!)
    return () => watch.disconnect()
  }, [])
  // ponytail: a request for each row that comes on screen; none once /v1/metrics itself says who reports a metric.
  const { path, params } = requestOf(rule ? rule.query : { metric: info.metric, agg: info.aggregations[0], group_by: [reporterOf(info.metric)] })
  // To the next five minutes, so that a row is not asked for again with every tick of the clock.
  const window = { from: Math.floor(range.from / STEP) * STEP, to: Math.ceil(range.to / STEP) * STEP }
  const { data, error } = useApi<MetricResult>(seen ? path : null, { ...params, from: iso(window.from), to: iso(window.to) }, { staleTime: STEP })
  const breach = rule?.state?.breaches[0]?.labels
  const lines = data?.series.filter((s) => !breach || Object.entries(breach).every(([k, v]) => s.labels[k] === v)) ?? []
  const who = breach ? Object.values(breach) : lines.map((s) => Object.values(s.labels)[0] ?? '').filter((s) => s && !s.startsWith('unknown_service'))
  return (
    <tr ref={row} tabIndex={0} onClick={open} onKeyDown={(e) => e.key === 'Enter' && open()}>
      <td className="py-2">
        <span className="flex min-w-0 items-center gap-3">
          {rule && <Lamp tone={toneOf(rule)} says="needs a look" />}
          <span className="min-w-0">
            <Link to="/metrics" search={search} tabIndex={-1} onClick={(e) => e.stopPropagation()} className="block truncate font-semibold" title={info.metric}>{info.metric}</Link>
            {(rule || info.description) && <span className="block truncate text-sm font-normal text-muted-foreground">{rule?.name ?? info.description}</span>}
          </span>
        </span>
      </td>
      <td>
        {isSilent(info) ? (
          <span className="text-sm">Last seen {ago(info.last_seen)}</span>
        ) : !data ? (
          error ? <span className="text-sm" title={error.message}>Could not be loaded</span> : seen && <span className="placeholder block h-1.5 w-full max-w-44 rounded-full" />
        ) : !lines.length ? (
          <span className="text-sm">Nothing in this range</span>
        ) : (
          <Sparkline values={trendOf({ ...data, series: lines }, window)} height={20} color={rule ? `var(--${toneOf(rule)})` : undefined} className="w-full max-w-44" />
        )}
      </td>
      <td className="truncate max-sm:hidden">{unitInWords(info.unit)}</td>
      <td className="truncate max-sm:hidden" title={who.join(', ') || undefined}>{who.length > 3 ? `${who.slice(0, 2).join(', ')} and ${who.length - 2} more` : who.join(', ')}</td>
    </tr>
  )
}
