// Infrastructure: Kubernetes clusters as the OpenTelemetry Collector reports them. Nodes with their CPU and
// memory against what they can hold, pods with phase, usage and restarts, deployments and namespaces; a node
// or a pod opens to its usage over time and, for a pod, what its apps sent.
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { type ReactNode, useMemo } from 'react'
import { ArrowLeft, Box, ScrollText, Server, Ship, Waypoints } from '@/components/icons'
import { TimeSeries } from '@/components/chart'
import { DataTable, Empty, ErrorBox, Loading, Panel, Segmented, ServiceName, Sparkline, Stat, StatStrip } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Input } from '@/components/ui/input'
import { useApi } from '@/lib/api'
import { bytes, compact, LEVEL_COLOR } from '@/lib/format'
import { iso, type TimeSearch } from '@/lib/time'
import { cn } from '@/lib/utils'

type Pod = {
  name: string; namespace: string; node: string; cluster: string; deployment: string; phase: string
  cpu: number | null; memory: number | null; cpu_request: number; cpu_limit: number; memory_request: number; memory_limit: number
  restarts: number; containers: number; ready_containers: number; seen_at: number
}
type K8sNode = {
  name: string; cluster: string; ready: boolean | null; memory_pressure: boolean; disk_pressure: boolean
  cpu: number | null; cpu_allocatable: number | null; memory: number | null; memory_allocatable: number | null
  filesystem: { used: number; capacity: number | null } | null
  pods: number; pods_allocatable: number | null; cpu_requests: number; memory_requests: number
  cpu_trend: (number | null)[]; memory_trend: (number | null)[]
}
type Deployment = { name: string; namespace: string; cluster: string; desired: number | null; available: number | null; pods: number; running: number; cpu: number; memory: number; restarts: number }
type Namespace = { name: string; cluster: string; pods: number; running: number; failing: number; deployments: number; cpu: number; memory: number; restarts: number }
type Kubernetes = { step: number; times: number[]; clusters: string[]; nodes: K8sNode[]; pods: Pod[]; deployments: Deployment[]; namespaces: Namespace[] }
type UsagePoint = { metric: string; container: string; bucket: number; value: number }

/** CPU in cores, read the way Kubernetes writes it: 250m below one core. */
const cores = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : v < 1 ? `${Math.round(v * 1000)}m` : `${v.toFixed(2)}`)
/** Moving between the list and a node or pod keeps the time range. */
const keepTime = (s: TimeSearch) => ({ range: s.range, from: s.from, to: s.to })
const ratioTone = (r: number) => (r >= 0.9 ? 'var(--error)' : r >= 0.75 ? 'var(--warn)' : 'var(--s1)')

/** How much of something is used, as a bar against what there is, with both numbers. */
function Usage({ used, total, format, wide }: { used: number | null; total: number | null; format: (v: number) => string; wide?: boolean }) {
  if (used === null) return <span className="text-faint">–</span>
  const ratio = total ? used / total : null
  return (
    <span className={cn('inline-grid items-center gap-x-2', wide ? 'w-56 grid-cols-[1fr_auto]' : 'w-40 grid-cols-[1fr_auto]')}>
      <span className="h-1.5 overflow-hidden rounded-full bg-secondary">
        {ratio !== null && <span className="block h-full rounded-full" style={{ width: `${Math.min(100, ratio * 100)}%`, background: ratioTone(ratio) }} />}
      </span>
      <span className="num text-right text-[11.5px] text-muted-foreground">
        {format(used)}
        {total ? <span className="text-faint"> / {format(total)}</span> : null}
      </span>
    </span>
  )
}

const PHASE_TONE: Record<string, string> = { Running: 'text-ok', Succeeded: 'text-muted-foreground', Pending: 'text-warn', Failed: 'text-error', Unknown: 'text-error' }
function Phase({ phase }: { phase: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5', PHASE_TONE[phase] ?? 'text-faint')}>
      <span className="size-1.5 rounded-full bg-current" />
      {phase || 'unknown'}
    </span>
  )
}

function NodeStatus({ n }: { n: K8sNode }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={cn('inline-flex items-center gap-1.5', n.ready === false ? 'text-error' : n.ready ? 'text-ok' : 'text-faint')}>
        <span className="size-1.5 rounded-full bg-current" />
        {n.ready === false ? 'Not ready' : n.ready ? 'Ready' : 'unknown'}
      </span>
      {n.memory_pressure && <span className="rounded-[3px] bg-warn/15 px-1 text-[10.5px] text-warn">memory pressure</span>}
      {n.disk_pressure && <span className="rounded-[3px] bg-warn/15 px-1 text-[10.5px] text-warn">disk pressure</span>}
    </span>
  )
}

type View = 'nodes' | 'pods' | 'deployments' | 'namespaces'

export function InfrastructurePage() {
  const range = useTimeRange('1h')
  const search = useSearch({ from: '/infrastructure' })
  const navigate = useNavigate({ from: '/infrastructure' })
  const view: View = search.view ?? 'nodes'
  const set = (s: Partial<typeof search>) => navigate({ search: (old) => ({ ...old, ...s }), replace: true })
  const { data, error, isLoading } = useApi<Kubernetes>('/v1/infra/kubernetes', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 20_000 })

  const cluster = search.cluster && data?.clusters.includes(search.cluster) ? search.cluster : undefined
  const q = (search.q ?? '').toLowerCase()
  const inScope = <T extends { cluster: string; namespace?: string; name: string }>(rows: T[]) =>
    rows.filter((r) => (!cluster || r.cluster === cluster) && (!search.namespace || !('namespace' in r) || r.namespace === search.namespace) && r.name.toLowerCase().includes(q))
  const nodes = inScope(data?.nodes ?? [])
  const pods = inScope(data?.pods ?? [])
  const deployments = inScope(data?.deployments ?? [])
  const namespaces = (data?.namespaces ?? []).filter((n) => (!cluster || n.cluster === cluster) && n.name.toLowerCase().includes(q))

  const allNodes = (data?.nodes ?? []).filter((n) => !cluster || n.cluster === cluster)
  const allPods = (data?.pods ?? []).filter((p) => !cluster || p.cluster === cluster)
  const sum = (rows: K8sNode[], k: 'cpu' | 'cpu_allocatable' | 'memory' | 'memory_allocatable') => rows.reduce((n, r) => n + (r[k] ?? 0), 0)
  const cpuUsed = sum(allNodes, 'cpu')
  const cpuTotal = sum(allNodes, 'cpu_allocatable')
  const memUsed = sum(allNodes, 'memory')
  const memTotal = sum(allNodes, 'memory_allocatable')
  const running = allPods.filter((p) => p.phase === 'Running').length
  const troubled = allPods.filter((p) => p.phase === 'Pending' || p.phase === 'Failed' || p.phase === 'Unknown').length
  const restarts = allPods.reduce((n, p) => n + p.restarts, 0)
  const ready = allNodes.filter((n) => n.ready).length
  const namespaceNames = [...new Set(allPods.map((p) => p.namespace))].sort()
  const times = useMemo(() => data?.times ?? [], [data?.times])

  const empty = !isLoading && !error && (data?.nodes.length ?? 0) === 0 && (data?.pods.length ?? 0) === 0

  return (
    <>
      <PageBar title="Infrastructure">
        {(data?.clusters.length ?? 0) > 1 && (
          <Segmented label="Cluster" value={cluster ?? ''} onChange={(c) => set({ cluster: c || undefined })} options={[{ value: '', label: 'All clusters' }, ...data!.clusters.map((c) => ({ value: c, label: c }))]} />
        )}
        <TimeRangePicker fallback="1h" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : empty ? (
          <Panel>
            <Empty icon={<Ship className="size-5" />} title="No Kubernetes metrics yet">
              <span className="grid max-w-xl gap-2 text-left">
                <span>
                  Run the OpenTelemetry Collector in the cluster: a DaemonSet with the <span className="num text-foreground">kubeletstats</span> receiver and the{' '}
                  <span className="num text-foreground">k8sattributes</span> processor on every node, and one replica with the <span className="num text-foreground">k8s_cluster</span> receiver, both
                  exporting OTLP here with an ingest key.
                </span>
                <span>
                  <span className="num text-foreground">examples/kubernetes/collector.yaml</span> is a ready configuration, and <span className="num text-foreground">examples/kubernetes/up.sh</span> starts a three-node
                  cluster in Docker with the example shop to try it.
                </span>
              </span>
            </Empty>
          </Panel>
        ) : (
          data && (
            <>
              <StatStrip>
                <Stat label="Nodes" value={`${ready} / ${allNodes.length}`} tone={ready < allNodes.length ? 'error' : undefined} hint={ready < allNodes.length ? `${allNodes.length - ready} not ready` : 'all ready'} />
                <Stat label="Pods running" value={running} tone={troubled ? 'warn' : undefined} hint={troubled ? `${troubled} pending or failed` : `of ${allPods.length}`} />
                <Stat label="CPU" value={cpuTotal ? `${Math.round((cpuUsed / cpuTotal) * 100)}%` : cores(cpuUsed)} hint={`${cores(cpuUsed)} of ${cores(cpuTotal)} cores`} />
                <Stat label="Memory" value={memTotal ? `${Math.round((memUsed / memTotal) * 100)}%` : bytes(memUsed)} hint={`${bytes(memUsed)} of ${bytes(memTotal)}`} />
                <Stat label="Container restarts" value={compact(restarts)} tone={restarts ? 'warn' : undefined} hint="since each container started" />
              </StatStrip>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented
                  label="Show"
                  value={view}
                  onChange={(v) => set({ view: v === 'nodes' ? undefined : v })}
                  options={[
                    { value: 'nodes', label: <Count label="Nodes" n={allNodes.length} /> },
                    { value: 'pods', label: <Count label="Pods" n={allPods.length} /> },
                    { value: 'deployments', label: <Count label="Deployments" n={(data.deployments ?? []).filter((d) => !cluster || d.cluster === cluster).length} /> },
                    { value: 'namespaces', label: <Count label="Namespaces" n={namespaceNames.length} /> },
                  ]}
                />
                {(view === 'pods' || view === 'deployments') && namespaceNames.length > 1 && (
                  <Segmented label="Namespace" value={search.namespace ?? ''} onChange={(n) => set({ namespace: n || undefined })} options={[{ value: '', label: 'All' }, ...namespaceNames.map((n) => ({ value: n, label: n }))]} />
                )}
                <Input value={search.q ?? ''} onChange={(e) => set({ q: e.target.value || undefined })} placeholder={`Filter ${view}`} aria-label={`Filter ${view}`} className="ml-auto h-7 w-56 text-[12.5px]" />
              </div>
              <Panel bodyClassName="p-1">
                {view === 'nodes' && <NodesTable rows={nodes} times={times} />}
                {view === 'pods' && <PodsTable rows={pods} />}
                {view === 'deployments' && <DeploymentsTable rows={deployments} onPick={(d) => set({ view: 'pods', namespace: d.namespace, q: d.name })} />}
                {view === 'namespaces' && <NamespacesTable rows={namespaces} onPick={(n) => set({ view: 'pods', namespace: n.name, q: undefined })} />}
              </Panel>
            </>
          )
        )}
      </div>
    </>
  )
}

function Count({ label, n }: { label: string; n: number }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {label}
      <span className="num text-[11px] text-faint">{n}</span>
    </span>
  )
}

function NodesTable({ rows, times }: { rows: K8sNode[]; times: number[] }) {
  const navigate = useNavigate()
  return (
    <DataTable
      rows={rows}
      rowKey={(n) => n.name}
      initialSort={{ key: 'name', desc: false }}
      onRowClick={(n) => navigate({ to: '/infrastructure/nodes/$node', params: { node: n.name }, search: keepTime })}
      empty={<Empty icon={<Server className="size-5" />} title="No nodes">Node metrics come from the kubeletstats receiver.</Empty>}
      columns={[
        { key: 'name', header: 'Node', cell: (n) => <span className="flex items-center gap-2"><Server className="size-3.5 text-faint" /><span className="num font-medium">{n.name}</span></span>, sort: (n) => n.name },
        { key: 'status', header: 'Status', cell: (n) => <NodeStatus n={n} />, sort: (n) => Number(n.ready) },
        { key: 'cpu', header: 'CPU (cores)', cell: (n) => <Usage used={n.cpu} total={n.cpu_allocatable} format={cores} />, sort: (n) => (n.cpu ?? 0) / (n.cpu_allocatable || 1) },
        { key: 'memory', header: 'Memory', cell: (n) => <Usage used={n.memory} total={n.memory_allocatable} format={bytes} />, sort: (n) => (n.memory ?? 0) / (n.memory_allocatable || 1) },
        { key: 'pods', header: 'Pods', align: 'right', cell: (n) => <span className="num">{n.pods}{n.pods_allocatable ? <span className="text-faint"> / {n.pods_allocatable}</span> : null}</span>, sort: (n) => n.pods },
        { key: 'trend', header: `CPU, ${times.length ? 'over the window' : ''}`, cell: (n) => <Sparkline values={n.cpu_trend} height={20} className="w-28" /> },
      ]}
    />
  )
}

function PodsTable({ rows }: { rows: Pod[] }) {
  const navigate = useNavigate()
  return (
    <DataTable
      rows={rows}
      rowKey={(p) => `${p.namespace}/${p.name}`}
      initialSort={{ key: 'cpu', desc: true }}
      onRowClick={(p) => navigate({ to: '/infrastructure/pods/$namespace/$pod', params: { namespace: p.namespace, pod: p.name }, search: keepTime })}
      empty={<Empty icon={<Box className="size-5" />} title="No pods">Pods come from the kubeletstats and k8s_cluster receivers.</Empty>}
      columns={[
        {
          key: 'name',
          header: 'Pod',
          cell: (p) => (
            <span className="grid leading-tight">
              <span className="num font-medium">{p.name}</span>
              <span className="text-[11px] text-faint">{p.namespace} · {p.deployment}</span>
            </span>
          ),
          sort: (p) => p.name,
        },
        { key: 'phase', header: 'Phase', cell: (p) => <Phase phase={p.phase} />, sort: (p) => p.phase },
        { key: 'node', header: 'Node', cell: (p) => <span className="num text-muted-foreground">{p.node || '–'}</span>, sort: (p) => p.node },
        { key: 'cpu', header: 'CPU (cores)', cell: (p) => <Usage used={p.cpu} total={p.cpu_limit || p.cpu_request || null} format={cores} />, sort: (p) => p.cpu ?? -1 },
        { key: 'memory', header: 'Memory', cell: (p) => <Usage used={p.memory} total={p.memory_limit || p.memory_request || null} format={bytes} />, sort: (p) => p.memory ?? -1 },
        { key: 'ready', header: 'Ready', align: 'right', cell: (p) => (p.containers ? <span className={cn('num', p.ready_containers < p.containers ? 'text-warn' : 'text-muted-foreground')}>{p.ready_containers}/{p.containers}</span> : <span className="text-faint">–</span>) },
        { key: 'restarts', header: 'Restarts', align: 'right', cell: (p) => <span className={cn('num', p.restarts ? 'text-warn' : 'text-faint')}>{p.restarts}</span>, sort: (p) => p.restarts },
      ]}
    />
  )
}

function DeploymentsTable({ rows, onPick }: { rows: Deployment[]; onPick: (d: Deployment) => void }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(d) => `${d.namespace}/${d.name}`}
      initialSort={{ key: 'name', desc: false }}
      onRowClick={onPick}
      empty={<Empty icon={<Box className="size-5" />} title="No deployments">Deployments come from the k8s_cluster receiver.</Empty>}
      columns={[
        { key: 'name', header: 'Deployment', cell: (d) => <span className="grid leading-tight"><span className="num font-medium">{d.name}</span><span className="text-[11px] text-faint">{d.namespace}</span></span>, sort: (d) => d.name },
        {
          key: 'available',
          header: 'Available',
          cell: (d) => {
            const want = d.desired ?? d.pods
            const have = d.available ?? d.running
            return (
              <span className="inline-flex items-center gap-2">
                <span className={cn('num', have < want ? 'text-warn' : 'text-ok')}>{have}/{want}</span>
                <span className="flex gap-0.5">{Array.from({ length: Math.min(want, 12) }, (_, i) => <span key={i} className={cn('h-2.5 w-1.5 rounded-[1px]', i < have ? 'bg-ok/70' : 'bg-warn/50')} />)}</span>
              </span>
            )
          },
          sort: (d) => (d.available ?? d.running) / Math.max(1, d.desired ?? d.pods),
        },
        { key: 'cpu', header: 'CPU (cores)', align: 'right', cell: (d) => <span className="num">{cores(d.cpu)}</span>, sort: (d) => d.cpu },
        { key: 'memory', header: 'Memory', align: 'right', cell: (d) => <span className="num">{bytes(d.memory)}</span>, sort: (d) => d.memory },
        { key: 'restarts', header: 'Restarts', align: 'right', cell: (d) => <span className={cn('num', d.restarts ? 'text-warn' : 'text-faint')}>{d.restarts}</span>, sort: (d) => d.restarts },
      ]}
    />
  )
}

function NamespacesTable({ rows, onPick }: { rows: Namespace[]; onPick: (n: Namespace) => void }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(n) => `${n.cluster}/${n.name}`}
      initialSort={{ key: 'cpu', desc: true }}
      onRowClick={onPick}
      columns={[
        { key: 'name', header: 'Namespace', cell: (n) => <span className="num font-medium">{n.name}</span>, sort: (n) => n.name },
        { key: 'pods', header: 'Pods running', align: 'right', cell: (n) => <span className="num">{n.running}<span className="text-faint"> / {n.pods}</span></span>, sort: (n) => n.pods },
        { key: 'failing', header: 'Pending or failed', align: 'right', cell: (n) => <span className={cn('num', n.failing ? 'text-error' : 'text-faint')}>{n.failing}</span>, sort: (n) => n.failing },
        { key: 'deployments', header: 'Deployments', align: 'right', cell: (n) => <span className="num">{n.deployments}</span>, sort: (n) => n.deployments },
        { key: 'cpu', header: 'CPU (cores)', align: 'right', cell: (n) => <span className="num">{cores(n.cpu)}</span>, sort: (n) => n.cpu },
        { key: 'memory', header: 'Memory', align: 'right', cell: (n) => <span className="num">{bytes(n.memory)}</span>, sort: (n) => n.memory },
        { key: 'restarts', header: 'Restarts', align: 'right', cell: (n) => <span className={cn('num', n.restarts ? 'text-warn' : 'text-faint')}>{n.restarts}</span>, sort: (n) => n.restarts },
      ]}
    />
  )
}

/** Every bucket of the window on the axis, and one line per metric (per container, for a pod). */
function useUsageSeries(points: UsagePoint[], step: number, range: { from: number; to: number }) {
  return useMemo(() => {
    const times: number[] = []
    for (let t = Math.floor(range.from / 1000 / step) * step; t < range.to / 1000; t += step) times.push(t)
    const line = (metric: string, container = '') => {
      const at = new Map(points.filter((p) => p.metric === metric && p.container === container).map((p) => [p.bucket, p.value]))
      return times.map((t) => at.get(t) ?? null) as number[]
    }
    const containers = (metric: string) => [...new Set(points.filter((p) => p.metric === metric && p.container).map((p) => p.container))].sort()
    return { times, line, containers }
  }, [points, step, range.from, range.to])
}

function BackToList({ view }: { view: View }) {
  return (
    <Link
      to="/infrastructure"
      search={(s: TimeSearch) => ({ ...keepTime(s), view: view === 'nodes' ? undefined : view })}
      aria-label="All of the cluster"
      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
    </Link>
  )
}

export function InfraNodePage() {
  const { node } = useParams({ from: '/infrastructure/nodes/$node' })
  const range = useTimeRange('1h')
  const { data: n, error } = useApi<K8sNode & { step: number; series: UsagePoint[]; pods: Pod[] }>(`/v1/infra/kubernetes/nodes/${encodeURIComponent(node)}`, { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 20_000 })
  const usage = useUsageSeries(n?.series ?? [], n?.step ?? 60, range)
  return (
    <>
      <PageBar back={<BackToList view="nodes" />} title={<span className="flex items-center gap-2"><Server className="size-3.5 text-faint" /><span className="num">{node}</span>{n && <NodeStatus n={n} />}</span>}>
        <TimeRangePicker fallback="1h" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={error} />
        {!n ? (
          !error && <Loading />
        ) : (
          <>
            <StatStrip>
              <Stat label="CPU" value={n.cpu_allocatable && n.cpu !== null ? `${Math.round((n.cpu / n.cpu_allocatable) * 100)}%` : cores(n.cpu)} hint={`${cores(n.cpu)} of ${cores(n.cpu_allocatable)} cores · ${cores(n.cpu_requests)} requested`} />
              <Stat label="Memory" value={n.memory_allocatable && n.memory !== null ? `${Math.round((n.memory / n.memory_allocatable) * 100)}%` : bytes(n.memory)} hint={`${bytes(n.memory)} of ${bytes(n.memory_allocatable)} · ${bytes(n.memory_requests)} requested`} />
              <Stat label="Pods" value={n.pods} hint={n.pods_allocatable ? `room for ${n.pods_allocatable}` : undefined} />
              <Stat label="Disk" value={n.filesystem?.capacity ? `${Math.round((n.filesystem.used / n.filesystem.capacity) * 100)}%` : bytes(n.filesystem?.used)} hint={n.filesystem ? `${bytes(n.filesystem.used)} of ${bytes(n.filesystem.capacity)}` : undefined} />
              <Stat label="Cluster" value={<span className="text-[15px]">{n.cluster || '–'}</span>} />
            </StatStrip>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel title="CPU (cores)" bodyClassName="p-3">
                <TimeSeries times={usage.times} height={190} format={cores} series={[{ label: 'used', color: 'var(--s1)', values: usage.line('k8s.node.cpu.usage') }, ...(n.cpu_allocatable ? [{ label: 'allocatable', color: 'var(--faint)', values: usage.times.map(() => n.cpu_allocatable!) }] : [])]} />
              </Panel>
              <Panel title="Memory (working set)" bodyClassName="p-3">
                <TimeSeries times={usage.times} height={190} format={bytes} series={[{ label: 'used', color: 'var(--s3)', values: usage.line('k8s.node.memory.working_set') }, ...(n.memory_allocatable ? [{ label: 'allocatable', color: 'var(--faint)', values: usage.times.map(() => n.memory_allocatable!) }] : [])]} />
              </Panel>
            </div>
            <Panel title={`Pods on ${node}`} bodyClassName="p-1">
              <PodsTable rows={n.pods} />
            </Panel>
          </>
        )}
      </div>
    </>
  )
}

export function InfraPodPage() {
  const { namespace, pod } = useParams({ from: '/infrastructure/pods/$namespace/$pod' })
  const range = useTimeRange('1h')
  const { data: p, error } = useApi<Pod & { step: number; series: UsagePoint[]; services: { service: string; spans: number; errors: number }[]; logs: { level: string; n: number }[] }>(
    `/v1/infra/kubernetes/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(pod)}`,
    { from: iso(range.from), to: iso(range.to) },
    { refetchInterval: 20_000 },
  )
  const usage = useUsageSeries(p?.series ?? [], p?.step ?? 60, range)
  const where = [`k8s.pod.name:${pod}`]
  const perContainer = (metric: string, podMetric: string, palette: string[]): { label: string; color: string; values: number[] }[] => {
    const names = usage.containers(metric)
    return names.length ? names.map((c, i) => ({ label: c, color: palette[i % palette.length]!, values: usage.line(metric, c) })) : [{ label: 'pod', color: palette[0]!, values: usage.line(podMetric) }]
  }
  const logTotal = p?.logs.reduce((n, l) => n + l.n, 0) ?? 0
  return (
    <>
      <PageBar back={<BackToList view="pods" />} title={<span className="flex items-center gap-2"><Box className="size-3.5 text-faint" /><span className="num">{pod}</span>{p && <Phase phase={p.phase} />}</span>}>
        <TimeRangePicker fallback="1h" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={error} />
        {!p ? (
          !error && <Loading />
        ) : (
          <>
            <StatStrip>
              <Stat label="CPU" value={cores(p.cpu)} hint={[p.cpu_request && `requests ${cores(p.cpu_request)}`, p.cpu_limit && `limit ${cores(p.cpu_limit)}`].filter(Boolean).join(' · ') || 'no requests or limits'} />
              <Stat label="Memory" value={bytes(p.memory)} hint={[p.memory_request && `requests ${bytes(p.memory_request)}`, p.memory_limit && `limit ${bytes(p.memory_limit)}`].filter(Boolean).join(' · ') || 'no requests or limits'} />
              <Stat label="Restarts" value={p.restarts} tone={p.restarts ? 'warn' : undefined} hint={p.containers ? `${p.ready_containers} of ${p.containers} containers ready` : undefined} />
              <Stat
                label="Runs on"
                value={
                  <Link to="/infrastructure/nodes/$node" params={{ node: p.node }} search={keepTime} className="num text-[15px] hover:underline">
                    {p.node || '–'}
                  </Link>
                }
                hint={`${p.namespace} · ${p.deployment}`}
              />
            </StatStrip>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel title="CPU (cores)" bodyClassName="p-3">
                <TimeSeries times={usage.times} height={190} format={cores} series={[...perContainer('container.cpu.usage', 'k8s.pod.cpu.usage', ['var(--s1)', 'var(--s4)', 'var(--s5)']), ...(p.cpu_limit ? [{ label: 'limit', color: 'var(--error)', values: usage.times.map(() => p.cpu_limit) }] : [])]} />
              </Panel>
              <Panel title="Memory (working set)" bodyClassName="p-3">
                <TimeSeries times={usage.times} height={190} format={bytes} series={[...perContainer('container.memory.working_set', 'k8s.pod.memory.working_set', ['var(--s3)', 'var(--s2)', 'var(--s6)']), ...(p.memory_limit ? [{ label: 'limit', color: 'var(--error)', values: usage.times.map(() => p.memory_limit) }] : [])]} />
              </Panel>
            </div>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel title={<span className="inline-flex items-center gap-2"><Waypoints className="size-3.5 text-faint" />Traces from this pod</span>} bodyClassName="grid gap-2 p-4 text-[12.5px]">
                {p.services.length === 0 && <span className="text-faint">No spans from this pod in the window.</span>}
                {p.services.map((s) => (
                  <Row key={s.service} left={<Link to="/services/$service" params={{ service: s.service }} search={{}} className="hover:underline"><ServiceName name={s.service} /></Link>}>
                    <span className="num">{compact(s.spans)} spans</span>
                    {s.errors > 0 && <span className="num text-error">{compact(s.errors)} failed</span>}
                    <Link to="/traces" search={{ service: [s.service], where, all: true }} className="text-primary hover:underline">Open traces</Link>
                  </Row>
                ))}
              </Panel>
              <Panel title={<span className="inline-flex items-center gap-2"><ScrollText className="size-3.5 text-faint" />Logs from this pod</span>} bodyClassName="grid gap-2 p-4 text-[12.5px]">
                {logTotal === 0 && <span className="text-faint">No logs from this pod in the window.</span>}
                {logTotal > 0 && (
                  <>
                    <span className="flex h-2 overflow-hidden rounded-full bg-secondary">
                      {p.logs.map((l) => <span key={l.level} style={{ width: `${(l.n / logTotal) * 100}%`, background: LEVEL_COLOR[l.level] ?? 'var(--faint)' }} title={`${l.level}: ${l.n}`} />)}
                    </span>
                    <span className="flex flex-wrap gap-x-3 text-muted-foreground">
                      {p.logs.map((l) => <span key={l.level} className="num">{l.level} {compact(l.n)}</span>)}
                      <Link to="/logs" search={{ where }} className="ml-auto text-primary hover:underline">Open logs</Link>
                    </span>
                  </>
                )}
              </Panel>
            </div>
          </>
        )}
      </div>
    </>
  )
}

function Row({ left, children }: { left: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="min-w-0 flex-1 truncate">{left}</span>
      {children}
    </div>
  )
}
