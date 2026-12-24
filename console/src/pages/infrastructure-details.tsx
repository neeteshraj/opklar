// The pages of one node, one pod and one machine. What is wrong with it comes first, in a sentence and with the chart that
// shows it; where all is well, its figures come first.
import { Link, useParams, useSearch } from '@tanstack/react-router'
import { Children, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { type ChartMarker, type ChartSeries, TimeSeries } from '@/components/chart'
import { Box, Monitor, ScrollText, Server, Waypoints } from '@/components/icons'
import { DisksTable, EventsTable, PodsTable } from '@/components/infrastructure-tables'
import { ChartSkeleton, Empty, ErrorBox, More, Once, Panel, seriesColor, Stat, StatStrip, State } from '@/components/kit'
import { LogRows } from '@/components/log-rows'
import { MetricChart } from '@/components/metric-chart'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { ApiError, type LogPage, useApi } from '@/lib/api'
import { ago, bytes, compact, fmt } from '@/lib/format'
import { iso, isWhole, stepsOf, type TimeSearch } from '@/lib/time'
import { cn } from '@/lib/utils'
import { cores, count, type Events, full, fullness, honest, type Host, hostMatters, hostStanding, isTrouble, type K8sEvent, type K8sNode, keepTime, type Matter, nodeMatters, ofBytes, ofCores, type Pod, ranOutOfMemory, shareOf, type Stand, standing, standOf, troubleOf, upper, type UsagePoint } from './infrastructure-state'

type Answer<T> = { data?: T; error: unknown }
const LIVE = { refetchInterval: 20_000 }
const isGone = (error: unknown) => error instanceof ApiError && error.status === 404
const TONE = { red: 'error', amber: 'warn' } as const
const listed = (...parts: (string | number | false | null | undefined)[]) => parts.filter(Boolean).join(', ')
const toneOf = (share: number | null) => { const t = fullness(share); return t && TONE[t] }

/** The window of the page: for its calls, for its links (other pages have other defaults, so it is always named), and on the axis of its charts. */
function useWindow() {
  const range = useTimeRange('1h', '7d')
  const timesOf = (step = 60) => stepsOf(range, step)
  const during = { from: iso(range.from), to: iso(range.to) }
  const time: TimeSearch = range.preset ? { range: range.preset } : during
  return { range, during, time, timesOf }
}

/** A value for each moment of the axis: one without any is a gap. */
function along(times: number[], points: { bucket: number; value: number | null }[]) {
  const at = new Map(points.map((p) => [p.bucket, p.value]))
  return times.map((t) => at.get(t) ?? null)
}

/** Says all of it in a place that would cut it short, on as many lines as it takes: a name or a figure's hint on a phone. */
const Whole = ({ children }: { children: ReactNode }) => <span className="whitespace-normal [overflow-wrap:anywhere]">{children}</span>

const Figure = ({ hint, ...stat }: ComponentProps<typeof Stat>) => <Stat {...stat} hint={hint && <Whole>{hint}</Whole>} />

/** The page of one thing: its title and how it stands, then what `children` make of it; or that it is gone, failed or on its way. */
function One<T>({ title, back, answer, stand, figures, gone, actions, children }: { title: string; back?: Record<string, unknown>; answer: Answer<T>; stand: Stand | null; figures: string[]; gone: { what: string; why: string }; actions?: ReactNode; children: (d: T) => ReactNode }) {
  const { data, error } = answer
  const missing = isGone(error)
  const said = missing ? null : honest(stand, error)
  return (
    <>
      <PageBar title={<Whole>{title}</Whole>} back={back} state={said && <State tone={said.tone}>{said.words}</State>}>
        {actions}
        <TimeRangePicker fallback="1h" max="7d" />
      </PageBar>
      <div className="page">
        {missing ? (
          <Empty icon={<Server />} title={`No ${gone.what} by this name in this range`}>
            <p>{gone.why}</p>
            <Button asChild variant="outline" size="sm" className="mt-4"><Link to="/infrastructure" search={((s: TimeSearch) => ({ ...keepTime(s), ...back })) as never}>See all {gone.what}s</Link></Button>
          </Empty>
        ) : (
          <>
            <ErrorBox error={error} />
            {data ? children(data) : !error && (
              <>
                <StatStrip loading>{figures.map((f) => <Stat key={f} label={f} value="" />)}</StatStrip>
                <Charts><ChartSkeleton height={176} /><ChartSkeleton height={176} /></Charts>
              </>
            )}
          </>
        )}
      </div>
    </>
  )
}

/** What is wrong, in one sentence, and under it what more there is to say. */
const Headline = ({ children, note }: { children: ReactNode; note?: ReactNode }) => (
  <header className="grid gap-1.5">
    <h2 className="max-w-[40ch] text-2xl font-semibold tracking-[-0.025em] text-balance">{children}</h2>
    {note}
  </header>
)
/** The first of what is wrong as the headline, the rest under it. */
const Matters = ({ all: [first, ...others] }: { all: Matter[] }) => (
  <Headline note={others.length > 0 && <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-muted-foreground">{others.map((m) => <State key={m.says} tone={m.tone}>{m.says}</State>)}</div>}>{first!.says}</Headline>
)

/** Charts beside each other where there is room. */
const Charts = ({ three = false, children }: { three?: boolean; children: ReactNode }) => (
  Children.count(children) > 0 && <div className="@container"><div className={cn('grid grid-cols-[minmax(0,1fr)] gap-x-9 gap-y-9', three ? '@3xl:grid-cols-3' : '@3xl:grid-cols-2')}>{children}</div></div>
)
/** Of the charts there are something to draw for: that of what is wrong stands first. */
const firstOf = (charts: (ReactElement | false)[], wrong?: string) => charts.filter((c) => !!c).sort((a, b) => Number(b.key === wrong) - Number(a.key === wrong))
type Line = Omit<ChartSeries, 'color'>
/** What is used over time, under the limit it must not reach; `label` says of what. The figures of the page say how much it is now. */
function Usage({ title, label, times, lines, format, limit, markers }: { title: string; label: string; times: number[]; lines: Line[]; format: (v: number) => string; limit?: { value: number; label: string } | false; markers?: ChartMarker[] }) {
  return (
    <Panel title={title} bodyClassName="-mt-3.5">
      {/* A single line has its label from the chart, in a row of this height. */}
      {lines.length > 1 && <p className="pb-2 leading-[1.625rem] text-muted-foreground">{label}</p>}
      {/* Below 180 px the chart draws its markers as bare lines: their flags would lie over the name of the limit. */}
      <TimeSeries quiet label={label} times={times} height={176} format={format} series={lines.map((l, i) => ({ ...l, color: l.dashed ? 'var(--faint)' : seriesColor(i) }))} limit={limit || undefined} markers={markers} />
    </Panel>
  )
}

export function InfraNodePage() {
  const { node } = useParams({ from: '/infrastructure/nodes/$node' })
  // Named in the address where two clusters may have a node of this name.
  const { cluster } = useSearch({ strict: false }) as { cluster?: string }
  const { during, time, timesOf } = useWindow()
  const answer = useApi<K8sNode & { step: number; series: UsagePoint[]; pod_list: Pod[]; events: K8sEvent[] }>(`/v1/infra/kubernetes/nodes/${encodeURIComponent(node)}`, { ...during, cluster }, LIVE)
  const where = [`k8s.node.name:${node}`]
  return (
    <One
      title={node}
      answer={answer}
      stand={answer.data ? standing([answer.data], answer.data.pod_list, true) : null}
      figures={['CPU', 'Memory', 'Disk', 'Pods running']}
      gone={{ what: 'node', why: 'It has left the cluster, or it sent nothing in the last three minutes of this range.' }}
      actions={
        <>
          <Button asChild variant="outline" size="sm"><Link to="/infrastructure/hosts/$host" params={{ host: node }} search={keepTime} title="The machine it runs on: its own CPU, load, memory, disks and network"><Monitor /> Machine</Link></Button>
          <Button asChild variant="outline" size="sm"><Link to="/traces" search={{ ...time, where, all: true }}><Waypoints /> Traces</Link></Button>
          <Button asChild variant="outline" size="sm"><Link to="/logs" search={{ ...time, where }}><ScrollText /> Logs</Link></Button>
        </>
      }
    >
      {(n) => {
        const matters = nodeMatters(n)
        const times = timesOf(n.step)
        const reported = (metric: string) => n.series.some((p) => p.metric === metric)
        const line = (metric: string): Line[] => [{ label: 'used', values: along(times, n.series.filter((p) => p.metric === metric)) }]
        const capacity = n.filesystem?.capacity
        const [cpu, memory, disk] = [shareOf(n.cpu, n.cpu_allocatable), shareOf(n.memory, n.memory_allocatable), shareOf(n.filesystem?.used, capacity)]
        const charts = firstOf([
          reported('k8s.node.cpu.usage') && <Usage key="cpu" title="CPU" label="Cores in use" times={times} format={cores} lines={line('k8s.node.cpu.usage')} limit={!!n.cpu_allocatable && { value: n.cpu_allocatable, label: `${ofCores(n.cpu_allocatable)} allocatable` }} />,
          reported('k8s.node.memory.working_set') && <Usage key="memory" title="Memory" label="In use" times={times} format={bytes} lines={line('k8s.node.memory.working_set')} limit={!!n.memory_allocatable && { value: n.memory_allocatable, label: `${bytes(n.memory_allocatable)} allocatable` }} />,
          reported('k8s.node.filesystem.usage') && <Usage key="disk" title="Disk" label="In use" times={times} format={bytes} lines={line('k8s.node.filesystem.usage')} limit={!!capacity && { value: capacity, label: `${bytes(capacity)} in all` }} />,
        ], matters[0]?.of)
        const figures = (
          <StatStrip>
            <Figure label="CPU" value={cpu === null ? ofCores(n.cpu) : full(cpu)} tone={toneOf(cpu)} hint={listed(n.cpu !== null && ofCores(n.cpu, n.cpu_allocatable), `${cores(n.cpu_requests)} requested`)} />
            <Figure label="Memory" value={memory === null ? bytes(n.memory) : full(memory)} tone={toneOf(memory)} hint={listed(n.memory !== null && ofBytes(n.memory, n.memory_allocatable), `${bytes(n.memory_requests)} requested`)} />
            {n.filesystem && <Figure label="Disk" value={disk === null ? bytes(n.filesystem.used) : full(disk)} tone={toneOf(disk)} hint={ofBytes(n.filesystem.used, capacity)} />}
            <Figure label="Pods running" value={n.pods} hint={n.pods_allocatable ? `room for ${n.pods_allocatable}` : undefined} />
            {n.cluster && <Figure label="Cluster" value={n.cluster} />}
          </StatStrip>
        )
        return (
          <>
            {matters.length > 0 && <Matters all={matters} />}
            {!matters.length && figures}
            <Charts three={charts.length === 3}>{charts}</Charts>
            {matters.length > 0 && figures}
            <Panel title="Pods"><PodsTable onNode pods={n.pod_list} empty={<Empty slim title="No pods">Nothing runs here at the end of this range.</Empty>} /></Panel>
            <Panel title="Events"><EventsTable one events={n.events} empty={<Empty slim title="None in this range">Kubernetes noted nothing about the node itself.</Empty>} /></Panel>
          </>
        )
      }}
    </One>
  )
}

export function InfraPodPage() {
  const { namespace, pod } = useParams({ from: '/infrastructure/pods/$namespace/$pod' })
  const { range, during, time, timesOf } = useWindow()
  const where = [`k8s.pod.name:${pod}`]
  const answer = useApi<Pod & { step: number; series: UsagePoint[]; services: { service: string; spans: number; errors: number }[]; logs: { level: string; n: number }[]; events: K8sEvent[] }>(
    `/v1/infra/kubernetes/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(pod)}`,
    during,
    LIVE,
  )
  const stand = answer.data ? standOf(answer.data) : null
  const logs = useApi<LogPage>('/v1/logs', { ...during, where, level: ['warn', 'error', 'fatal'], limit: 8 }, LIVE)
  // Kubernetes notes on the node, not on the pod, that something was stopped for its memory.
  const onNode = useApi<Events>(stand?.words === 'restarting' && answer.data?.node ? '/v1/infra/kubernetes/events' : null, { ...during, kind: 'Node', name: answer.data?.node }, LIVE)
  return (
    <One
      title={pod}
      back={{ view: 'pods' }}
      answer={answer}
      stand={stand && { ...stand, words: `${upper(stand.words)}${answer.data!.phase === 'Running' && isTrouble(stand) ? `, ${answer.data!.ready_containers} of ${answer.data!.containers} ready` : ''}` }}
      figures={['CPU', 'Memory', 'Restarts', 'Runs on']}
      gone={{ what: 'pod', why: 'It is gone, or it sent nothing in the last three minutes of this range. The pod that takes its place has another name.' }}
    >
      {(p) => {
        const times = timesOf(p.step)
        const bad = (logs.data?.logs ?? []).filter((l) => l.level === 'fatal' || l.level === 'error')
        const lines = (metric: string, whole: string): Line[] => {
          const points = p.series.filter((s) => s.metric === metric && s.container)
          const names = [...new Set(points.map((s) => s.container))].sort()
          return names.length ? names.map((c) => ({ label: c, values: along(times, points.filter((s) => s.container === c)) })) : [{ label: 'pod', values: along(times, p.series.filter((s) => s.metric === whole)) }]
        }
        const [cpu, memory] = [lines('container.cpu.usage', 'k8s.pod.cpu.usage'), lines('container.memory.working_set', 'k8s.pod.memory.working_set')]
        const peak = p.memory_limit ? Math.max(0, ...memory.flatMap((l) => l.values.map((v) => v ?? 0))) / p.memory_limit : 0
        const outOfMemory = ranOutOfMemory(p.events, bad.map((l) => l.body), onNode.data?.events ?? [], peak)
        const trouble = troubleOf(p, p.events, outOfMemory)
        const starts = p.events.filter((e) => e.reason === 'Started')
        // The last it wrote before it stopped says more than that it stopped.
        const last = stand?.words === 'restarting' && !outOfMemory ? bad[0]?.body : undefined
        // One that has not started has no logs and traces to miss.
        const ran = p.phase !== 'Pending'
        // One that no node can take runs nowhere, whatever its metrics say.
        const node = !ran && p.events.some((e) => e.reason === 'FailedScheduling') ? '' : p.node
        const limits = (limit: number, request: number, print: (v: number) => string) => listed(limit && `limit ${print(limit)}`, request && `${print(request)} requested`) || 'no limit, nothing requested'
        const link = 'text-primary'
        const partOf = <><Link to="/infrastructure" search={{ ...time, view: 'pods', namespace, q: p.deployment }} className={link}>{p.deployment}</Link> in {namespace}</>
        const charts = p.series.length > 0 && [
          <Usage key="cpu" title="CPU" label="Cores in use" times={times} format={cores} lines={cpu} limit={!!p.cpu_limit && { value: p.cpu_limit, label: `limit ${ofCores(p.cpu_limit)}` }} />,
          <Usage key="memory" title="Memory" label={starts.length ? 'In use, a line at each start' : 'In use'} times={times} format={bytes} lines={memory} limit={!!p.memory_limit && { value: p.memory_limit, label: `limit ${bytes(p.memory_limit)}` }} markers={starts.map((e) => ({ at: Date.parse(e.time) / 1000, label: 'started' }))} />,
        ]
        const figures = (
          <StatStrip>
            <Figure label="CPU" value={ofCores(p.cpu)} tone={toneOf(shareOf(p.cpu, p.cpu_limit))} hint={limits(p.cpu_limit, p.cpu_request, cores)} />
            <Figure label="Memory" value={bytes(p.memory)} tone={toneOf(shareOf(p.memory, p.memory_limit))} hint={limits(p.memory_limit, p.memory_request, bytes)} />
            <Figure label="Restarts" value={p.restarts} tone={stand?.words === 'restarting' ? 'error' : undefined} hint={p.containers ? `${p.ready_containers} of ${p.containers} ${p.containers === 1 ? 'container' : 'containers'} ready` : undefined} />
            <Figure label="Runs on" value={node ? <Link to="/infrastructure/nodes/$node" params={{ node }} search={((s: TimeSearch) => ({ ...keepTime(s), cluster: p.cluster || undefined })) as never} className="underline decoration-faint decoration-1 underline-offset-4 hover:decoration-current">{node}</Link> : 'No node yet'} hint={partOf} />
          </StatStrip>
        )
        return (
          <>
            {trouble ? (
              <Headline
                note={
                  <>
                    {(trouble.why || last) && <p className="max-w-[80ch] text-pretty">{trouble.why ?? <code className="font-mono text-sm [overflow-wrap:anywhere]">{last}</code>}</p>}
                    {starts[0] && <p className="text-muted-foreground">Started again {ago(starts[0].time)}</p>}
                  </>
                }
              >
                {trouble.says}
              </Headline>
            ) : (
              figures
            )}
            {/* What it was stopped for shows in its memory more often than in its CPU. */}
            {charts && <Charts>{trouble ? charts.toReversed() : charts}</Charts>}
            {trouble && figures}
            {(ran || p.logs.length > 0) && (
              <Panel title="Logs" actions={p.logs.length > 0 && <More to="/logs" search={{ ...time, where }}>All its logs</More>}>
                {p.logs.length ? (
                  <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
                    <MetricChart view="bar" query={{ source: 'logs', measure: 'count', where, group_by: 'level' }} range={range} height={110} />
                    <Once of={[logs]} rows={4}>
                      {logs.data?.logs.length ? <LogRows lines={logs.data.logs} end={(l) => l.trace_id && <Link to="/traces/$traceId" params={{ traceId: l.trace_id }} search={{ span: l.span_id || undefined }} className="text-xs text-muted-foreground underline decoration-faint underline-offset-3 hover:text-foreground">Trace</Link>} /> : <p className="text-muted-foreground">None of them is a warning or an error.</p>}
                    </Once>
                  </div>
                ) : (
                  <Empty slim title="None in this range">Its log lines appear here once they carry the name of the pod.</Empty>
                )}
              </Panel>
            )}
            {(ran || p.services.length > 0) && (
              <Panel title="Traces" actions={p.services.length > 0 && <More to="/traces" search={{ ...time, where, all: true }}>All its spans</More>}>
                {p.services.length ? (
                  <ul className="grid gap-2">
                    {p.services.map((s) => (
                      <li key={s.service} className="num flex flex-wrap items-baseline gap-x-5 gap-y-1">
                        <Link to="/services/$service" params={{ service: s.service }} search={time} className={cn(link, 'font-semibold')}>{s.service}</Link>
                        <Link to="/traces" search={{ ...time, service: [s.service], where, all: true }} className="text-muted-foreground hover:text-foreground hover:underline">{compact(s.spans)} {s.spans === 1 ? 'span' : 'spans'}</Link>
                        {s.errors > 0 && <Link to="/traces" search={{ ...time, service: [s.service], where, all: true, status: 'error' }} className="font-semibold text-error hover:underline">{compact(s.errors)} failed</Link>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty slim title="None in this range">Its spans appear here once they carry the name of the pod.</Empty>
                )}
              </Panel>
            )}
            <Panel title="Events"><EventsTable one events={p.events} empty={<Empty slim title="None in this range">Kubernetes noted nothing about it.</Empty>} /></Panel>
          </>
        )
      }}
    </One>
  )
}

export function InfraHostPage() {
  const { host } = useParams({ from: '/infrastructure/hosts/$host' })
  const { range, during, timesOf } = useWindow()
  const answer = useApi<Host & { step: number; series: { bucket: number; cpu: number | null; memory: number | null; load1: number | null }[]; io: { metric: string; direction: string; bucket: number; rate: number }[] }>(`/v1/infra/hosts/${encodeURIComponent(host)}`, during, LIVE)
  const h = answer.data
  const matters = h ? hostMatters(h) : []
  return (
    <One
      title={host}
      back={{ section: 'hosts' }}
      answer={answer}
      stand={matters[0] ? { tone: matters[0].tone, words: upper(matters[0].words) } : h ? hostStanding([h]) : null}
      figures={['CPU', 'Memory', 'Load', 'Fullest disk']}
      gone={{ what: 'host', why: 'It is off, it has another name, or it sent nothing in the last three minutes of this range.' }}
      actions={h?.k8s_node && <Button asChild variant="outline" size="sm"><Link to="/infrastructure/nodes/$node" params={{ node: h.k8s_node }} search={((s: TimeSearch) => ({ ...keepTime(s), cluster: h.cluster })) as never}><Box /> Kubernetes node</Link></Button>}
    >
      {(h) => {
        const times = timesOf(h.step)
        const line = (key: 'cpu' | 'memory' | 'load1'): Line[] => [{ label: 'used', values: along(times, h.series.map((p) => ({ bucket: p.bucket, value: p[key] }))) }]
        // A rate is measured from one report to the next: a part of a bucket, at either end of the window, reads low.
        const flow = (metric: string, direction: string, label: string): Line => ({ label, values: along(times, h.io.filter((p) => p.metric === metric && p.direction === direction).map((p) => ({ bucket: p.bucket, value: p.rate }))).map((v, i) => (isWhole(times[i]!, h.step, range) ? v : null)) })
        const { m1, m5, m15 } = h.load
        const load = (v: number | null) => v?.toFixed(2) ?? '–'
        const disk = h.filesystem
        const memory = shareOf(h.memory?.used, h.memory?.total)
        const what = listed([h.os, h.arch].filter(Boolean).join(' '), h.cpus && count(h.cpus, 'CPU'))
        const disks = <Panel title="Disks"><DisksTable disks={h.filesystems} /></Panel>
        const figures = (
          <StatStrip>
            <Figure label="CPU" value={full(h.cpu)} tone={toneOf(h.cpu)} hint={what} />
            <Figure label="Memory" value={full(memory)} tone={toneOf(memory)} hint={h.memory && ofBytes(h.memory.used, h.memory.total)} />
            <Figure label="Load" value={load(m1)} tone={h.cpus && (m5 ?? 0) > h.cpus ? 'warn' : undefined} hint={m5 !== null && `${load(m5)} over 5 min, ${load(m15)} over 15 min`} />
            <Figure label="Fullest disk" value={full(disk?.utilization ?? null)} tone={toneOf(disk?.utilization ?? null)} hint={disk && `${bytes(disk.total - disk.used)} left on ${disk.mountpoint}`} />
          </StatStrip>
        )
        const reported = (key: 'cpu' | 'memory' | 'load1') => h.series.some((p) => p[key] !== null)
        const flows = (metric: string) => h.io.some((p) => p.metric === metric)
        const charts = firstOf([
          reported('cpu') && <Usage key="cpu" title="CPU" label="Busy" times={times} format={full} lines={line('cpu')} limit={{ value: 1, label: h.cpus ? `all ${h.cpus} CPUs` : 'all of it' }} />,
          reported('memory') && <Usage key="memory" title="Memory" label="In use" times={times} format={full} lines={line('memory')} limit={{ value: 1, label: h.memory ? `all ${bytes(h.memory.total)}` : 'all of it' }} />,
          // More load than CPUs is worth a look, not a fault: their number is a line to compare with, not a limit.
          reported('load1') && <Usage key="load" title="Load" label="Processes running or waiting" times={times} format={fmt} lines={[{ ...line('load1')[0]!, label: 'over 1 min' }, ...(h.cpus ? [{ label: 'CPUs', values: times.map(() => h.cpus), dashed: true }] : [])]} />,
          flows('system.network.io') && <Usage key="network" title="Network" label="Per second" times={times} format={bytes} lines={[flow('system.network.io', 'receive', 'in'), flow('system.network.io', 'transmit', 'out')]} />,
          flows('system.disk.io') && <Usage key="activity" title="Disk activity" label="Per second" times={times} format={bytes} lines={[flow('system.disk.io', 'read', 'read'), flow('system.disk.io', 'write', 'written')]} />,
        ], matters[0]?.of)
        const fullDisk = matters[0]?.of === 'disk'
        return (
          <>
            {matters.length > 0 && <Matters all={matters} />}
            {fullDisk && disks}
            {!matters.length && figures}
            <Charts>{charts.slice(0, 2)}</Charts>
            {matters.length > 0 && figures}
            <Charts three={charts.length === 5}>{charts.slice(2)}</Charts>
            {!fullDisk && disks}
          </>
        )
      }}
    </One>
  )
}
