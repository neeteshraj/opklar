// Infrastructure: Kubernetes clusters as the OpenTelemetry Collector reports them. Nodes with their CPU and
// memory against what they can hold, pods with phase, usage and restarts, deployments and namespaces; a node
// or a pod opens to its usage over time and, for a pod, what its apps sent.
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { type ReactNode, useMemo } from 'react'
import { AlertTriangle, ArrowLeft, Box, Monitor, ScrollText, Server, Ship, Waypoints } from '@/components/icons'
import { Checkbox } from '@/components/ui/checkbox'
import { TimeSeries } from '@/components/chart'
import { DataTable, Empty, ErrorBox, Loading, Panel, Segmented, ServiceName, Sparkline, Stat, StatStrip } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Input } from '@/components/ui/input'
import { useApi } from '@/lib/api'
import { ago, bytes, clock, compact, LEVEL_COLOR, percent } from '@/lib/format'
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
type K8sEvent = { time: string; level: string; warning: boolean; reason: string; kind: string; object: string; namespace: string; node: string; message: string; count: number; cluster: string }
type Events = { events: K8sEvent[]; reasons: { reason: string; level: string; n: number; objects: number }[] }
type UsagePoint = { metric: string; container: string; bucket: number; value: number }

/** CPU in cores, read the way Kubernetes writes it: 250m below one core. */
const cores = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) ? '–' : v >= 1 ? v.toFixed(2) : v >= 0.01 ? `${Math.round(v * 1000)}m` : v > 0 ? `${(v * 1000).toFixed(1)}m` : '0m'
/** Moving between the list and a node or pod keeps the time range. */
const keepTime = (s: TimeSearch) => ({ range: s.range, from: s.from, to: s.to })
const ratioTone = (r: number) => (r >= 0.9 ? 'var(--error)' : r >= 0.75 ? 'var(--warn)' : 'var(--s1)')

/** How much of something is used, as a bar against what there is, with both numbers. */
function Usage({ used, total, format, wide }: { used: number | null; total: number | null; format: (v: number) => string; wide?: boolean }) {
  if (used === null) return <span className="text-faint">–</span>
  const ratio = total ? used / total : null
  return (
    // The bar keeps its width; the figures take what they need, so a long one never squeezes the bar away.
    <span className={cn('inline-grid items-center gap-x-2', wide ? 'grid-cols-[120px_auto]' : 'grid-cols-[72px_auto]')}>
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
/** A pod's phase; Running with containers not ready (crash looping, failing probes) says so. */
function Phase({ phase, pod }: { phase: string; pod?: Pick<Pod, 'containers' | 'ready_containers'> }) {
  const unready = phase === 'Running' && pod && pod.containers > 0 && pod.ready_containers < pod.containers
  return (
    <span className={cn('inline-flex items-center gap-1.5', unready ? 'text-warn' : (PHASE_TONE[phase] ?? 'text-faint'))}>
      <span className="size-1.5 rounded-full bg-current" />
      {unready ? 'Running, not ready' : phase || 'unknown'}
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

type View = 'nodes' | 'pods' | 'deployments' | 'namespaces' | 'events'

export function InfrastructurePage() {
  const range = useTimeRange('1h', '7d')
  const search = useSearch({ from: '/infrastructure' })
  const navigate = useNavigate({ from: '/infrastructure' })
  const view: View = search.view ?? 'nodes'
  const set = (s: Partial<typeof search>) => navigate({ search: (old) => ({ ...old, ...s }), replace: true })
  const section = search.section ?? 'kubernetes'
  const { data, error, isLoading } = useApi<Kubernetes>(section === 'kubernetes' ? '/v1/infra/kubernetes' : null, { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 20_000 })
  const events = useApi<Events>(section === 'kubernetes' && view === 'events' ? '/v1/infra/kubernetes/events' : null, { from: iso(range.from), to: iso(range.to), warnings: search.warnings ? 'true' : undefined }, { refetchInterval: 20_000 })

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
  const sectionPicker = (
    <Segmented
      label="Section"
      value={section}
      onChange={(v) => navigate({ search: (old) => ({ range: old.range, from: old.from, to: old.to, section: v === 'kubernetes' ? undefined : v }), replace: true })}
      options={[
        { value: 'kubernetes', label: 'Kubernetes' },
        { value: 'hosts', label: 'Hosts' },
      ]}
    />
  )
  if (section === 'hosts')
    return (
      <>
        <PageBar title="Infrastructure">
          {sectionPicker}
          <TimeRangePicker fallback="1h" max="7d" />
        </PageBar>
        <HostsSection q={search.q} onQuery={(q) => set({ q })} />
      </>
    )

  return (
    <>
      <PageBar title="Infrastructure">
        {sectionPicker}
        {(data?.clusters.length ?? 0) > 1 && (
          <Segmented label="Cluster" value={cluster ?? ''} onChange={(c) => set({ cluster: c || undefined })} options={[{ value: '', label: 'All clusters' }, ...data!.clusters.map((c) => ({ value: c, label: c }))]} />
        )}
        <TimeRangePicker fallback="1h" max="7d" />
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
                    { value: 'events', label: 'Events' },
                  ]}
                />
                {(view === 'pods' || view === 'deployments') && namespaceNames.length > 1 && (
                  <Segmented label="Namespace" value={search.namespace ?? ''} onChange={(n) => set({ namespace: n || undefined })} options={[{ value: '', label: 'All' }, ...namespaceNames.map((n) => ({ value: n, label: n }))]} />
                )}
                {view === 'events' && (
                  <label className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                    <Checkbox checked={!!search.warnings} onCheckedChange={(on) => set({ warnings: on ? true : undefined })} />
                    Warnings only
                  </label>
                )}
                <Input value={search.q ?? ''} onChange={(e) => set({ q: e.target.value || undefined })} placeholder={`Filter ${view}`} aria-label={`Filter ${view}`} className="ml-auto h-7 w-56 text-[12.5px]" />
              </div>
              {view === 'events' && events.data && <ReasonStrip reasons={events.data.reasons} />}
              <Panel bodyClassName="p-1">
                {view === 'events' && <EventsTable rows={(events.data?.events ?? []).filter((e) => (!cluster || e.cluster === cluster) && `${e.object} ${e.reason} ${e.message}`.toLowerCase().includes(q))} loading={events.isLoading} />}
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
        { key: 'phase', header: 'Phase', cell: (p) => <Phase phase={p.phase} pod={p} />, sort: (p) => p.phase },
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
  const range = useTimeRange('1h', '7d')
  const { data: n, error } = useApi<K8sNode & { step: number; series: UsagePoint[]; pod_list: Pod[]; events: K8sEvent[] }>(`/v1/infra/kubernetes/nodes/${encodeURIComponent(node)}`, { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 20_000 })
  const usage = useUsageSeries(n?.series ?? [], n?.step ?? 60, range)
  return (
    <>
      <PageBar back={<BackToList view="nodes" />} title={<span className="flex items-center gap-2"><Server className="size-3.5 text-faint" /><span className="num">{node}</span>{n && <NodeStatus n={n} />}</span>}>
        <Link to="/infrastructure/hosts/$host" params={{ host: node }} search={keepTime} className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] hover:bg-secondary" title="The machine's own CPU, load, memory, disks and network">
          <Monitor className="size-3.5" /> Machine
        </Link>
        <TimeRangePicker fallback="1h" max="7d" />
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
              <PodsTable rows={n.pod_list} />
            </Panel>
            <Panel title={`Events for ${node}`} bodyClassName="p-1">
              <EventsTable rows={n.events} compact />
            </Panel>
          </>
        )}
      </div>
    </>
  )
}

export function InfraPodPage() {
  const { namespace, pod } = useParams({ from: '/infrastructure/pods/$namespace/$pod' })
  const range = useTimeRange('1h', '7d')
  const { data: p, error } = useApi<Pod & { step: number; series: UsagePoint[]; services: { service: string; spans: number; errors: number }[]; logs: { level: string; n: number }[]; events: K8sEvent[] }>(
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
      <PageBar back={<BackToList view="pods" />} title={<span className="flex items-center gap-2"><Box className="size-3.5 text-faint" /><span className="num">{pod}</span>{p && <Phase phase={p.phase} pod={p} />}</span>}>
        <TimeRangePicker fallback="1h" max="7d" />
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
            <Panel title={`Events for ${pod}`} bodyClassName="p-1">
              <EventsTable rows={p.events} compact />
            </Panel>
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

/** What happened in the cluster, newest first; a Warning stands out. Objects open to their page when there is one. */
function EventsTable({ rows, loading, compact: small }: { rows: K8sEvent[]; loading?: boolean; compact?: boolean }) {
  if (loading) return <Loading />
  return (
    <DataTable
      rows={rows}
      rowKey={(e) => `${e.time}${e.object}${e.reason}${e.count}`}
      empty={<Empty icon={<Ship className="size-5" />} title="No events">Events come from the collector's k8s_events receiver. The API server keeps them for about an hour.</Empty>}
      columns={[
        { key: 'time', header: 'When', cell: (e) => <span className="num text-muted-foreground" title={clock(e.time)}>{ago(e.time)}</span>, sort: (e) => e.time },
        {
          key: 'reason',
          header: 'Reason',
          cell: (e) => (
            <span className={cn('inline-flex items-center gap-1.5 font-medium', e.warning ? 'text-warn' : 'text-foreground')}>
              {e.warning && <AlertTriangle className="size-3" />}
              {e.reason}
              {e.count > 1 && <span className="num rounded-[3px] bg-secondary px-1 text-[10.5px] font-normal text-muted-foreground">x{e.count}</span>}
            </span>
          ),
          sort: (e) => e.reason,
        },
        ...(small
          ? []
          : [
              {
                key: 'object',
                header: 'Object',
                cell: (e: K8sEvent) => {
                  const label = (
                    <span className="grid leading-tight">
                      <span className="num">{e.object}</span>
                      <span className="text-[11px] text-faint">{e.kind}{e.namespace ? ` · ${e.namespace}` : ''}</span>
                    </span>
                  )
                  if (e.kind === 'Pod' && e.namespace)
                    return <Link to="/infrastructure/pods/$namespace/$pod" params={{ namespace: e.namespace, pod: e.object }} search={keepTime} className="hover:underline">{label}</Link>
                  if (e.kind === 'Node') return <Link to="/infrastructure/nodes/$node" params={{ node: e.object }} search={keepTime} className="hover:underline">{label}</Link>
                  return label
                },
                sort: (e: K8sEvent) => e.object,
              },
            ]),
        { key: 'message', header: 'Message', cell: (e) => <span className="block max-w-[560px] truncate text-muted-foreground" title={e.message}>{e.message}</span> },
      ]}
    />
  )
}

/** How often each reason came up: a quick read on what the cluster is going through. */
function ReasonStrip({ reasons }: { reasons: Events['reasons'] }) {
  if (!reasons.length) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {reasons.map((r) => (
        <span key={r.reason} className={cn('inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[12px]', r.level === 'warn' || r.level === 'error' ? 'border-warn/40 bg-warn/10 text-warn' : 'text-muted-foreground')}>
          {r.reason}
          <span className="num text-[11px] opacity-80">{compact(r.n)}</span>
        </span>
      ))}
    </div>
  )
}

// ---------- hosts ----------

type Filesystem = { device: string; mountpoint: string; used: number; total: number; utilization: number }
type Host = {
  name: string; os?: string; arch?: string; k8s_node?: string; cluster?: string; cpus: number | null; cpu: number | null
  load: { m1: number | null; m5: number | null; m15: number | null }
  memory: { used: number; total: number } | null; filesystem: Filesystem | null; filesystems: Filesystem[]
  network: { receive: number | null; transmit: number | null }; disk: { read: number | null; write: number | null }
  cpu_trend: (number | null)[]; memory_trend: (number | null)[]; seen_at: number
}
const perSecond = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${bytes(v)}/s`)

function HostsSection({ q, onQuery }: { q?: string; onQuery: (q: string | undefined) => void }) {
  const range = useTimeRange('1h', '7d')
  const navigate = useNavigate()
  const { data, error, isLoading } = useApi<{ hosts: Host[] }>('/v1/infra/hosts', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 20_000 })
  const hosts = (data?.hosts ?? []).filter((h) => h.name.toLowerCase().includes((q ?? '').toLowerCase()))
  const all = data?.hosts ?? []
  const avg = (v: (number | null)[]) => {
    const n = v.filter((x): x is number => x !== null)
    return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null
  }
  const memUsed = all.reduce((n, h) => n + (h.memory?.used ?? 0), 0)
  const memTotal = all.reduce((n, h) => n + (h.memory?.total ?? 0), 0)
  const busiest = all.reduce<Host | null>((m, h) => (!m || (h.cpu ?? 0) > (m.cpu ?? 0) ? h : m), null)
  const fullest = all.reduce<Host | null>((m, h) => (!m || (h.filesystem?.utilization ?? 0) > (m.filesystem?.utilization ?? 0) ? h : m), null)
  return (
    <div className="grid gap-3 p-4">
      <ErrorBox error={error} />
      {isLoading ? (
        <Loading />
      ) : all.length === 0 ? (
        <Panel>
          <Empty icon={<Monitor className="size-5" />} title="No hosts yet">
            <span className="grid max-w-xl gap-2 text-left">
              <span>
                Run the OpenTelemetry Collector on each machine with the <span className="num text-foreground">hostmetrics</span> receiver (the cpu, load, memory, filesystem, network and disk scrapers) and the{' '}
                <span className="num text-foreground">resourcedetection</span> processor for host.name, exporting OTLP here with an ingest key.
              </span>
              <span>On Kubernetes, <span className="num text-foreground">examples/kubernetes/collector.yaml</span> already does it on every node.</span>
            </span>
          </Empty>
        </Panel>
      ) : (
        <>
          <StatStrip>
            <Stat label="Hosts" value={all.length} hint={[...new Set(all.map((h) => h.os).filter(Boolean))].join(', ') || undefined} />
            <Stat label="CPU, average" value={percent(avg(all.map((h) => h.cpu)))} hint={busiest ? `busiest ${busiest.name} at ${percent(busiest.cpu)}` : undefined} />
            <Stat label="Memory" value={memTotal ? `${Math.round((memUsed / memTotal) * 100)}%` : '–'} hint={`${bytes(memUsed)} of ${bytes(memTotal)}`} />
            <Stat label="Fullest disk" value={percent(fullest?.filesystem?.utilization)} tone={(fullest?.filesystem?.utilization ?? 0) >= 0.9 ? 'error' : (fullest?.filesystem?.utilization ?? 0) >= 0.8 ? 'warn' : undefined} hint={fullest?.filesystem ? `${fullest.name} ${fullest.filesystem.mountpoint}` : undefined} />
          </StatStrip>
          <div className="flex">
            <Input value={q ?? ''} onChange={(e) => onQuery(e.target.value || undefined)} placeholder="Filter hosts" aria-label="Filter hosts" className="ml-auto h-7 w-56 text-[12.5px]" />
          </div>
          <Panel bodyClassName="p-1">
            <DataTable
              rows={hosts}
              rowKey={(h) => h.name}
              initialSort={{ key: 'cpu', desc: true }}
              onRowClick={(h) => navigate({ to: '/infrastructure/hosts/$host', params: { host: h.name }, search: keepTime })}
              columns={[
                {
                  key: 'name',
                  header: 'Host',
                  cell: (h) => (
                    <span className="grid leading-tight">
                      <span className="flex items-center gap-2"><Monitor className="size-3.5 text-faint" /><span className="num font-medium">{h.name}</span></span>
                      <span className="pl-[22px] text-[11px] text-faint">{[h.os, h.arch, h.cpus && `${h.cpus} CPUs`, h.k8s_node && 'Kubernetes node'].filter(Boolean).join(' · ')}</span>
                    </span>
                  ),
                  sort: (h) => h.name,
                },
                { key: 'cpu', header: 'CPU', cell: (h) => <Usage used={h.cpu === null ? null : h.cpu * 100} total={100} format={(v) => `${v.toFixed(0)}%`} />, sort: (h) => h.cpu ?? -1 },
                { key: 'load', header: 'Load 1 · 5 · 15m', align: 'right', cell: (h) => <span className="num text-muted-foreground">{[h.load.m1, h.load.m5, h.load.m15].map((v) => (v === null ? '–' : v.toFixed(2))).join(' · ')}</span>, sort: (h) => h.load.m1 ?? 0 },
                { key: 'memory', header: 'Memory', cell: (h) => <Usage used={h.memory?.used ?? null} total={h.memory?.total ?? null} format={bytes} />, sort: (h) => (h.memory ? h.memory.used / h.memory.total : 0) },
                { key: 'disk', header: 'Fullest disk', cell: (h) => (h.filesystem ? <span title={`${h.filesystem.device} on ${h.filesystem.mountpoint}`}><Usage used={h.filesystem.used} total={h.filesystem.total} format={bytes} /></span> : <span className="text-faint">–</span>), sort: (h) => h.filesystem?.utilization ?? 0 },
                { key: 'network', header: 'Network in · out', align: 'right', cell: (h) => <span className="num text-muted-foreground">{perSecond(h.network.receive)} · {perSecond(h.network.transmit)}</span>, sort: (h) => (h.network.receive ?? 0) + (h.network.transmit ?? 0) },
                { key: 'trend', header: 'CPU, over the window', cell: (h) => <Sparkline values={h.cpu_trend} height={20} className="w-28" /> },
              ]}
            />
          </Panel>
        </>
      )}
    </div>
  )
}

export function InfraHostPage() {
  const { host } = useParams({ from: '/infrastructure/hosts/$host' })
  const range = useTimeRange('1h', '7d')
  const { data: h, error } = useApi<Host & { step: number; series: { bucket: number; cpu: number | null; memory: number | null; load1: number | null }[]; io: { metric: string; direction: string; bucket: number; rate: number }[] }>(
    `/v1/infra/hosts/${encodeURIComponent(host)}`,
    { from: iso(range.from), to: iso(range.to) },
    { refetchInterval: 20_000 },
  )
  const times = useMemo(() => {
    const t: number[] = []
    if (h) for (let x = Math.floor(range.from / 1000 / h.step) * h.step; x < range.to / 1000; x += h.step) t.push(x)
    return t
  }, [h, range.from, range.to])
  const at = new Map((h?.series ?? []).map((p) => [p.bucket, p]))
  const io = (metric: string, direction: string) => {
    const m = new Map((h?.io ?? []).filter((p) => p.metric === metric && p.direction === direction).map((p) => [p.bucket, p.rate]))
    return times.map((t) => m.get(t) ?? null) as number[]
  }
  return (
    <>
      <PageBar
        back={
          <Link to="/infrastructure" search={(s: TimeSearch) => ({ ...keepTime(s), section: 'hosts' as const })} aria-label="All hosts" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={<span className="flex items-center gap-2"><Monitor className="size-3.5 text-faint" /><span className="num">{host}</span>{h?.os && <span className="rounded-[3px] bg-secondary px-1.5 text-[11px] text-muted-foreground">{[h.os, h.arch].filter(Boolean).join(' ')}</span>}</span>}
      >
        {h?.k8s_node && (
          <Link to="/infrastructure/nodes/$node" params={{ node: h.k8s_node }} search={keepTime} className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] hover:bg-secondary">
            <Ship className="size-3.5" /> Kubernetes node
          </Link>
        )}
        <TimeRangePicker fallback="1h" max="7d" />
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={error} />
        {!h ? (
          !error && <Loading />
        ) : (
          <>
            <StatStrip>
              <Stat label="CPU" value={percent(h.cpu)} hint={h.cpus ? `${h.cpus} CPUs` : undefined} />
              <Stat label="Load" value={h.load.m1?.toFixed(2) ?? '–'} hint={`5m ${h.load.m5?.toFixed(2) ?? '–'} · 15m ${h.load.m15?.toFixed(2) ?? '–'}`} tone={h.cpus && (h.load.m5 ?? 0) > h.cpus ? 'warn' : undefined} />
              <Stat label="Memory" value={h.memory ? `${Math.round((h.memory.used / h.memory.total) * 100)}%` : '–'} hint={h.memory ? `${bytes(h.memory.used)} of ${bytes(h.memory.total)}` : undefined} />
              <Stat label="Network" value={perSecond((h.network.receive ?? 0) + (h.network.transmit ?? 0))} hint={`in ${perSecond(h.network.receive)} · out ${perSecond(h.network.transmit)}`} />
              <Stat label="Disk I/O" value={perSecond((h.disk.read ?? 0) + (h.disk.write ?? 0))} hint={`read ${perSecond(h.disk.read)} · write ${perSecond(h.disk.write)}`} />
            </StatStrip>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel title="CPU busy" bodyClassName="p-3">
                <TimeSeries times={times} height={180} area format={(v) => percent(v)} series={[{ label: 'busy', color: 'var(--s1)', values: times.map((t) => at.get(t)?.cpu ?? null) as number[] }]} />
              </Panel>
              <Panel title="Memory used" bodyClassName="p-3">
                <TimeSeries times={times} height={180} area format={(v) => percent(v)} series={[{ label: 'used', color: 'var(--s3)', values: times.map((t) => at.get(t)?.memory ?? null) as number[] }]} />
              </Panel>
              <Panel title="Load average (1m)" bodyClassName="p-3">
                <TimeSeries times={times} height={180} format={(v) => v.toFixed(2)} series={[{ label: 'load', color: 'var(--s4)', values: times.map((t) => at.get(t)?.load1 ?? null) as number[] }, ...(h.cpus ? [{ label: 'CPUs', color: 'var(--faint)', values: times.map(() => h.cpus!) }] : [])]} />
              </Panel>
              <Panel title="Network and disk" bodyClassName="p-3">
                <TimeSeries
                  times={times}
                  height={180}
                  format={perSecond}
                  series={[
                    { label: 'net in', color: 'var(--s1)', values: io('system.network.io', 'receive') },
                    { label: 'net out', color: 'var(--s2)', values: io('system.network.io', 'transmit') },
                    { label: 'disk read', color: 'var(--s5)', values: io('system.disk.io', 'read') },
                    { label: 'disk write', color: 'var(--s6)', values: io('system.disk.io', 'write') },
                  ]}
                />
              </Panel>
            </div>
            <Panel title="Filesystems" bodyClassName="p-1">
              <DataTable
                rows={h.filesystems}
                rowKey={(f) => `${f.device}${f.mountpoint}`}
                initialSort={{ key: 'used', desc: true }}
                columns={[
                  { key: 'mountpoint', header: 'Mounted on', cell: (f) => <span className="num">{f.mountpoint}</span>, sort: (f) => f.mountpoint },
                  { key: 'device', header: 'Device', cell: (f) => <span className="num text-muted-foreground">{f.device}</span> },
                  { key: 'used', header: 'Used', cell: (f) => <Usage used={f.used} total={f.total} format={bytes} wide />, sort: (f) => f.utilization },
                ]}
              />
            </Panel>
          </>
        )}
      </div>
    </>
  )
}
