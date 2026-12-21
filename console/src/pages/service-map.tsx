import dagre from '@dagrejs/dagre'
import { useNavigate } from '@tanstack/react-router'
import { Background, BaseEdge, Controls, EdgeLabelRenderer, type EdgeProps, getBezierPath, getSmoothStepPath, Handle, type Node, type NodeChangeset, type NodeProps, Panel as FlowPanel, Position, ReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { type ReactNode, useCallback, useMemo, useState } from 'react'
import { AppWindow, Box, Cloud, Database, type LucideIcon, ListOrdered, MemoryStick, Network, RotateCcw, Router, Server, Ship, X } from '@/components/icons'
import { Empty, ErrorBox, Loading, Segmented, serviceColor } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { type MapNode, type NodeKind, type Protocol, type ServiceMap, type ServiceSummary, useApi } from '@/lib/api'
import { compact, duration, percent, rate } from '@/lib/format'
import { useProjectId } from '@/lib/session'
import { iso } from '@/lib/time'
import { dotsFor, type Zone, zoneOf } from '@/lib/health'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

type Inbound = { calls: number; errors: number; p95_ms: number }
type CardData = { node: MapNode; summary?: ServiceSummary; inbound?: Inbound; seconds: number; dim?: boolean }
type GroupData = { label: string; title: string }
type EdgeData = { calls: number; error_rate: number; p95_ms: number; seconds: number; hovered?: boolean; structured: boolean; protocol: Protocol; label?: string; detail?: string; dim?: boolean }
// What the legend has picked out: kinds of part, health zones and kinds of line. Empty means no filter.
type Focus = { kinds: NodeKind[]; zones: Zone[]; protocols: Protocol[] }
const NO_FOCUS: Focus = { kinds: [], zones: [], protocols: [] }

/** How a part handles its requests: its own entry spans if it sends any, else the calls made to it. */
function handling(s: ServiceSummary | undefined, inbound: Inbound | undefined, seconds: number) {
  if (s) return { perSecond: s.rate_per_second, errorRate: s.error_rate, p95: s.p95_ms }
  if (inbound) return { perSecond: inbound.calls / Math.max(1, seconds), errorRate: inbound.calls ? inbound.errors / inbound.calls : 0, p95: inbound.p95_ms }
  return null
}
type Lines = 'curved' | 'structured'
type Grouping = 'none' | 'namespace' | 'node'

// A bare number is pixels in React Flow 13; a percentage of the box keeps a margin at any size.
const FIT = { padding: '6%', maxZoom: 1.25 } as const
const NODE_W = 236
const NODE_H = 78
const GROUP_PAD = 18

/** How each kind of node looks and reads: its icon, its colour, and what to call it. */
const KINDS: Record<NodeKind, { icon: LucideIcon; color: string; label: string }> = {
  service: { icon: Server, color: 'var(--s1)', label: 'Service' },
  gateway: { icon: Router, color: 'var(--s4)', label: 'Gateway or proxy' },
  frontend: { icon: AppWindow, color: 'var(--s5)', label: 'Front end' },
  database: { icon: Database, color: 'var(--s3)', label: 'Database' },
  cache: { icon: MemoryStick, color: 'var(--s2)', label: 'Cache' },
  queue: { icon: ListOrdered, color: 'var(--s6)', label: 'Message broker' },
  external: { icon: Cloud, color: 'var(--faint)', label: 'External API' },
}
const SPANS_OF_THEIR_OWN: NodeKind[] = ['service', 'gateway', 'frontend']

/** The group a node belongs to, for the chosen grouping: its Kubernetes namespace or node. */
function groupOf(n: MapNode, grouping: Grouping) {
  if (grouping === 'namespace') return n.k8s?.namespaces[0]
  if (grouping === 'node') return n.k8s?.nodes[0]
  return undefined
}

/** Left-to-right layered layout: callers to the left of what they call; a group's members kept together. */
function layout(map: ServiceMap, grouping: Grouping) {
  const g = new dagre.graphlib.Graph({ compound: grouping !== 'none' })
  g.setGraph({ rankdir: 'LR', nodesep: 28, ranksep: 72, marginx: 24, marginy: 24 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of map.nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H })
  if (grouping !== 'none') {
    for (const n of map.nodes) {
      const group = groupOf(n, grouping)
      if (!group) continue
      g.setNode(`group:${group}`, { paddingTop: 28, paddingLeft: GROUP_PAD, paddingRight: GROUP_PAD, paddingBottom: GROUP_PAD })
      g.setParent(n.id, `group:${group}`)
    }
  }
  for (const e of map.edges) g.setEdge(e.source, e.target)
  dagre.layout(g)
  return (id: string) => {
    const p = g.node(id)
    return { x: p.x - NODE_W / 2, y: p.y - NODE_H / 2 }
  }
}

/** Saved per project in this browser: how the map was last looked at, and cards moved by hand. */
function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    const saved = localStorage.getItem(key)
    return saved ? (JSON.parse(saved) as T) : initial
  })
  const set = useCallback(
    (next: T | ((v: T) => T)) =>
      setValue((v) => {
        const resolved = typeof next === 'function' ? (next as (v: T) => T)(v) : next
        localStorage.setItem(key, JSON.stringify(resolved))
        return resolved
      }),
    [key],
  )
  return [value, set] as const
}

export function ServiceMapPage() {
  const range = useTimeRange('1h', '24h')
  const navigate = useNavigate()
  const { resolved } = useTheme()
  const project = useProjectId() ?? ''
  const window = { from: iso(range.from), to: iso(range.to) }
  const map = useApi<ServiceMap>('/v1/service-map', window, { refetchInterval: 30_000 })
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', window)
  const seconds = (range.to - range.from) / 1000
  const [focus, setFocus] = useState<Focus>(NO_FOCUS)
  // Edge numbers show on hover: printed on every edge at once they collide and bury the map.
  const [hovered, setHovered] = useState<string | null>(null)
  const [lines, setLines] = useStored<Lines>('oriel.map-lines', 'curved')
  const [grouping, setGrouping] = useStored<Grouping>(`oriel.map-group.${project}`, 'none')
  // Cards moved by hand stay where they were put; the rest follow the layout. Per grouping: each lays out differently.
  const [moved, setMoved] = useStored<Record<string, { x: number; y: number }>>(`oriel.map-layout.${project}.${grouping}`, {})
  const [dragging, setDragging] = useState<Record<string, { x: number; y: number }>>({})
  const onNodesChange = useCallback(
    (changes: NodeChangeset<Node<CardData | GroupData>>) => {
      const dragged = changes.toArray().filter((c) => c.type === 'position' && c.position)
      if (!dragged.length) return
      // While a card moves it follows the pointer; where it is let go is saved.
      setDragging((d) => {
        const next = { ...d }
        for (const c of dragged) if (c.type === 'position' && c.position) next[c.id] = c.position
        return next
      })
      const done = dragged.filter((c) => c.type === 'position' && !c.dragging)
      if (done.length)
        setMoved((m) => {
          const next = { ...m }
          for (const c of done) if (c.type === 'position' && c.position) next[c.id] = c.position
          return next
        })
    },
    [setMoved],
  )
  const k8s = map.data?.nodes.some((n) => n.k8s) ?? false
  const effectiveGrouping: Grouping = k8s ? grouping : 'none'

  const { nodes, edges, kinds, protocols } = useMemo(() => {
    if (!map.data) return { nodes: [], edges: [], kinds: [] as NodeKind[], protocols: [] as Protocol[] }
    const at = layout(map.data, effectiveGrouping)
    const summary = new Map(services.data?.services.map((s) => [s.service, s]))
    // What sends no spans is described by the calls to it.
    const inbound = new Map<string, Inbound>()
    for (const e of map.data.edges) {
      const i = inbound.get(e.target) ?? { calls: 0, errors: 0, p95_ms: 0 }
      inbound.set(e.target, { calls: i.calls + e.calls, errors: i.errors + e.errors, p95_ms: Math.max(i.p95_ms, e.p95_ms) })
    }
    const position = (id: string) => dragging[id] ?? moved[id] ?? at(id)
    // The legend's picks: a part stays lit if it is of a picked kind and in a picked zone; a line if it is of a
    // picked kind and touches a lit part, so what calls the picked parts stays visible. Picking only kinds of
    // line lights the parts at their ends.
    const zoneOfNode = (n: MapNode) => {
      const h = handling(summary.get(n.id), inbound.get(n.id), seconds)
      return h ? zoneOf(n.kind, h).zone : 'ok'
    }
    const byNode = focus.kinds.length > 0 || focus.zones.length > 0
    const lineOk = (e: { protocol: Protocol }) => focus.protocols.length === 0 || focus.protocols.includes(e.protocol)
    const lit = new Set(
      map.data.nodes
        .filter((n) => (focus.kinds.length === 0 || focus.kinds.includes(n.kind)) && (focus.zones.length === 0 || focus.zones.includes(zoneOfNode(n))))
        .map((n) => n.id),
    )
    if (!byNode && focus.protocols.length) {
      lit.clear()
      for (const e of map.data.edges) if (lineOk(e)) lit.add(e.source).add(e.target)
    }
    const focusing = byNode || focus.protocols.length > 0
    const cards = map.data.nodes.map(
      (n): Node<CardData> => ({
        id: n.id,
        type: 'card',
        position: position(n.id),
        // Known up front, so the first fit to the view uses the real size rather than a default.
        width: NODE_W,
        height: NODE_H,
        data: { node: n, summary: summary.get(n.id), inbound: inbound.get(n.id), seconds, dim: focusing && !lit.has(n.id) },
        zIndex: 1,
      }),
    )
    // Groups are boxes drawn around where their members are now, so they follow cards moved by hand.
    const groups: Node<GroupData>[] = []
    if (effectiveGrouping !== 'none') {
      const members = new Map<string, { x: number; y: number }[]>()
      for (const n of map.data.nodes) {
        const group = groupOf(n, effectiveGrouping)
        if (group) members.set(group, [...(members.get(group) ?? []), position(n.id)])
      }
      for (const [label, points] of members) {
        const x = Math.min(...points.map((p) => p.x)) - GROUP_PAD
        const y = Math.min(...points.map((p) => p.y)) - GROUP_PAD - 22
        groups.push({
          id: `group:${label}`,
          type: 'group-box',
          position: { x, y },
          width: Math.max(...points.map((p) => p.x)) + NODE_W + GROUP_PAD - x,
          height: Math.max(...points.map((p) => p.y)) + NODE_H + GROUP_PAD - y,
          data: { label, title: effectiveGrouping === 'namespace' ? 'namespace' : 'node' },
          draggable: false,
          selectable: false,
          focusable: false,
          zIndex: 0,
          style: { pointerEvents: 'none' },
        })
      }
    }
    return {
      nodes: [...groups, ...cards],
      kinds: [...new Set(map.data.nodes.map((n) => n.kind))],
      protocols: [...new Set(map.data.edges.map((e) => e.protocol))],
      edges: map.data.edges.map((e) => {
        // A pair can talk more than one way (HTTP and gRPC): a line each.
        const id = `${e.source}->${e.target}:${e.protocol}`
        return {
          id,
          source: e.source,
          target: e.target,
          type: 'metrics',
          zIndex: 1,
          data: { calls: e.calls, error_rate: e.error_rate, p95_ms: e.p95_ms, seconds, hovered: hovered === id, structured: lines === 'structured', protocol: e.protocol, label: e.label, detail: e.detail, dim: focusing && !(lineOk(e) && (lit.has(e.source) || lit.has(e.target))) } satisfies EdgeData,
        }
      }),
    }
  }, [map.data, services.data, seconds, hovered, moved, dragging, effectiveGrouping, lines, focus])

  return (
    <>
      <PageBar title="Service map">
        {Object.keys(moved).length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 rounded-md text-[12px]"
            onClick={() => {
              setMoved({})
              setDragging({})
            }}
            title="Put every card back where the layout places it"
          >
            <RotateCcw className="size-3.5" /> Reset layout
          </Button>
        )}
        {k8s && (
          <Segmented
            label="Group by"
            value={grouping}
            onChange={(g) => {
              setGrouping(g)
              setDragging({})
            }}
            options={[
              { value: 'none', label: 'No groups' },
              { value: 'namespace', label: 'Namespace' },
              { value: 'node', label: 'Kubernetes node' },
            ]}
          />
        )}
        <Segmented
          label="Lines"
          value={lines}
          onChange={setLines}
          options={[
            { value: 'curved', label: 'Curved' },
            { value: 'structured', label: 'Structured' },
          ]}
        />
        <TimeRangePicker max="24h" />
      </PageBar>
      <div className="p-4">
        <ErrorBox error={map.error} />
        {map.isLoading ? (
          <Loading />
        ) : nodes.length === 0 ? (
          <Empty icon={<Network className="size-5" />} title="No calls between services in this time range">
            The map is built from traces: a span whose parent is in another service is a call between them, and client spans name the databases, caches, brokers and APIs outside.
          </Empty>
        ) : (
          <div className="h-[calc(100svh-48px-32px)] overflow-hidden rounded-md border bg-panel">
            <ReactFlow
              // A new grouping is a new layout: start it fitted to the view.
              key={effectiveGrouping}
              nodes={nodes}
              edges={edges}
              nodeTypes={{ card: Card, 'group-box': GroupBox }}
              edgeTypes={{ metrics: MetricsEdge }}
              onNodesChange={onNodesChange}
              nodesDraggable
              forceColorMode={resolved}
              fitView
              fitViewOptions={FIT}
              minZoom={0.25}
              proOptions={{ hideAttribution: true }}
              onEdgeMouseEnter={(_, e) => setHovered(e.id)}
              onEdgeMouseLeave={() => setHovered(null)}
              onNodeClick={(_, n) => {
                if (n.type !== 'card') return
                const node = (n.data as CardData).node
                if (SPANS_OF_THEIR_OWN.includes(node.kind)) navigate({ to: '/services/$service', params: { service: node.id } })
                else if (node.kind === 'external') navigate({ to: '/external/$target', params: { target: node.id }, search: {} })
                else if (node.kind === 'database' || node.kind === 'cache') navigate({ to: '/datastores/$target', params: { target: node.id }, search: {} })
              }}
            >
              <Background gap={20} size={1} color="var(--grid)" />
              <Controls showInteractive={false} position="bottom-right" />
              <FlowPanel position="bottom-left">
                <Legend kinds={kinds} protocols={protocols} focus={focus} onFocus={setFocus} />
              </FlowPanel>
            </ReactFlow>
          </div>
        )}
      </div>
    </>
  )
}

/** How each protocol's line is drawn: event-driven lines are dashed; gRPC and other RPC carry a label. */
const LINE: Record<Protocol, { label: string; dash?: string; pill: boolean }> = {
  http: { label: 'HTTP', pill: false },
  grpc: { label: 'gRPC', pill: true },
  rpc: { label: 'RPC', pill: true },
  messaging: { label: 'Event-driven (broker)', dash: '5 4', pill: true },
  db: { label: 'Database or cache', dash: '1.5 3', pill: false },
  other: { label: 'Other', pill: false },
}

/**
 * The key to the map, and its filter: click any kind of part, health zone or kind of line to light only
 * those, the rest dimmed. Picks within a group add up; click again to drop one.
 */
function Legend({ kinds, protocols, focus, onFocus }: { kinds: NodeKind[]; protocols: Protocol[]; focus: Focus; onFocus: (f: Focus | ((f: Focus) => Focus)) => void }) {
  const toggle = <K extends keyof Focus>(group: K, value: Focus[K][number]) => {
    // From the latest picks, so quick clicks add up rather than replace each other.
    onFocus((f) => {
      const list = f[group] as Focus[K][number][]
      return { ...f, [group]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value] }
    })
  }
  const active = focus.kinds.length + focus.zones.length + focus.protocols.length > 0
  const item = (on: boolean, group: string) =>
    cn('inline-flex h-6 items-center gap-1.5 rounded-md px-1.5 transition-colors hover:bg-secondary hover:text-foreground', on && 'bg-accent text-foreground ring-1 ring-primary/40', active && !on && group && 'opacity-60')
  return (
    <div role="toolbar" aria-label="Highlight on the map" className="flex max-w-[860px] flex-wrap items-center gap-x-1 gap-y-1 rounded-md border bg-background/90 px-1.5 py-1 text-[11px] text-muted-foreground backdrop-blur">
      {protocols.map((p) => {
        const on = focus.protocols.includes(p)
        return (
          <button key={p} type="button" aria-pressed={on} onClick={() => toggle('protocols', p)} className={item(on, 'protocols')}>
            <svg width="18" height="6" aria-hidden="true">
              <line x1="0" y1="3" x2="18" y2="3" stroke="currentColor" strokeWidth="1.5" strokeDasharray={LINE[p].dash} />
            </svg>
            {LINE[p].label}
          </button>
        )
      })}
      {protocols.length > 0 && <span className="px-0.5 text-foreground/20">|</span>}
      {(['ok', 'warn', 'bad'] as const).map((z) => {
        const on = focus.zones.includes(z)
        return (
          <button key={z} type="button" aria-pressed={on} onClick={() => toggle('zones', z)} className={item(on, 'zones')}>
            <span className="h-[3px] w-3 rounded-full" style={{ background: ZONE_COLOR[z] }} />
            {ZONE_LABEL[z]}
          </button>
        )
      })}
      <span className="px-0.5 text-foreground/20">|</span>
      {kinds.map((k) => {
        const { icon: Icon, color, label } = KINDS[k]
        const on = focus.kinds.includes(k)
        return (
          <button key={k} type="button" aria-pressed={on} onClick={() => toggle('kinds', k)} className={item(on, 'kinds')}>
            <Icon className="size-3" style={{ color }} />
            {label}
          </button>
        )
      })}
      {active && (
        <button type="button" onClick={() => onFocus(NO_FOCUS)} className="ml-1 inline-flex h-6 items-center gap-1 rounded-md border px-2 text-foreground hover:bg-secondary">
          <X className="size-3" /> Clear
        </button>
      )}
    </div>
  )
}

function GroupBox({ data }: NodeProps<Node<GroupData>>) {
  return (
    <div className="size-full rounded-lg border border-dashed border-foreground/15 bg-foreground/[0.025]">
      <div className="flex items-center gap-1.5 px-2.5 pt-1.5 text-[11px] text-muted-foreground">
        <Ship className="size-3 text-faint" />
        <span className="text-faint">{data.title}</span>
        <span className="num text-foreground/80">{data.label}</span>
      </div>
    </div>
  )
}

function Card({ data }: NodeProps<Node<CardData>>) {
  const { node: n, summary: s, inbound } = data
  const { icon: Icon, color, label } = KINDS[n.kind]
  // Services by their own entry spans; what sends none by the calls made to it.
  const stats = handling(s, inbound, data.seconds)
  const health = stats ? zoneOf(n.kind, stats) : null
  const bad = health?.zone === 'bad'
  const warn = health?.zone === 'warn'
  const clickable = n.kind !== 'queue'
  const where: ReactNode[] = []
  if (n.k8s?.namespaces.length) where.push(<span key="ns">ns {n.k8s.namespaces.join(', ')}</span>)
  if (n.k8s?.pods)
    where.push(
      <span key="pods" className="inline-flex items-center gap-0.5">
        <Box className="size-2.5" />
        {n.k8s.pods}
      </span>,
    )
  return (
    <div
      className={cn(
        'relative flex h-[78px] w-[236px] items-center gap-3 overflow-hidden rounded-md border bg-card px-3 shadow-none transition-[opacity,filter] duration-300',
        data.dim && 'opacity-20 saturate-0',
        clickable && 'cursor-pointer hover:border-primary/60',
        bad ? 'border-error/60' : warn ? 'border-warn/50' : n.kind === 'external' ? 'border-dashed' : '',
      )}
      title={`${label}${n.tech ? `: ${n.tech}` : ''}${health ? `\n${ZONE_LABEL[health.zone]}${health.reasons.length ? `: ${health.reasons.join('; ')}` : ''}` : ''}${n.k8s?.nodes.length ? `\nKubernetes node${n.k8s.nodes.length > 1 ? 's' : ''}: ${n.k8s.nodes.join(', ')}` : ''}${n.k8s?.cluster ? `\nCluster: ${n.k8s.cluster}` : ''}`}
    >
      <Handle type="target" position={Position.Left} className="!size-1.5 !border-0 !bg-faint" />
      <span className="relative grid size-8 shrink-0 place-items-center rounded-md" style={{ background: `color-mix(in oklab, ${color} 14%, transparent)` }}>
        <Icon className="size-4" style={{ color }} />
        {SPANS_OF_THEIR_OWN.includes(n.kind) && <span className="absolute -bottom-0.5 -left-0.5 size-2 rounded-full border-2 border-card" style={{ background: serviceColor(n.id) }} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12.5px] font-medium">{n.id}</div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-[11px] text-faint">
          <span className="truncate">{n.tech ?? label}</span>
          {where.length > 0 && <span className="text-foreground/20">·</span>}
          {where.map((w, i) => (
            <span key={i} className="inline-flex shrink-0 items-center gap-1.5">
              {i > 0 && <span className="text-foreground/20">·</span>}
              {w}
            </span>
          ))}
        </div>
        {stats ? (
          <div className="num mt-1 flex gap-2.5 text-[11px] text-muted-foreground">
            <span>{rate(stats.perSecond)}</span>
            <span className={stats.errorRate >= 0.05 ? 'text-error' : stats.errorRate >= 0.01 ? 'text-warn' : ''}>{percent(stats.errorRate)}</span>
            <span className={health?.reasons.some((r) => r.startsWith('p95')) ? (bad ? 'text-error' : 'text-warn') : ''}>p95 {duration(stats.p95)}</span>
          </div>
        ) : (
          <div className="mt-1 text-[11px] text-faint">no requests in</div>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="!size-1.5 !border-0 !bg-faint" />
      {health && <ZoneGauge zone={health.zone} />}
    </div>
  )
}

const ZONE_LABEL = { ok: 'Healthy', warn: 'Strained', bad: 'Failing' } as const
const ZONE_COLOR = { ok: 'var(--ok)', warn: 'var(--warn)', bad: 'var(--error)' } as const

/** Green, yellow and red along the card's foot, the zone it is in lit. */
function ZoneGauge({ zone }: { zone: Zone }) {
  return (
    <div className="absolute inset-x-0 bottom-0 grid h-[3px] grid-cols-3 gap-px" aria-label={ZONE_LABEL[zone]} role="img">
      {(['ok', 'warn', 'bad'] as const).map((z) => (
        <span key={z} style={{ background: ZONE_COLOR[z], opacity: z === zone ? 1 : 0.14 }} />
      ))}
    </div>
  )
}

/**
 * Dots travelling the edge from caller to callee: which way requests go, and how many. Busier calls carry
 * more dots, moving faster (see dotsFor). Hidden for people who ask for reduced motion.
 */
function FlowDots({ path, perSecond, color }: { path: string; perSecond: number; color: string }) {
  if (perSecond <= 0) return null
  const { dots, seconds } = dotsFor(perSecond)
  return (
    <g className="flow-dots" aria-hidden="true">
      {Array.from({ length: dots }, (_, i) => (
        <circle key={i} r={2.25} fill={color} opacity={0.9}>
          <animateMotion dur={`${seconds}s`} repeatCount="indefinite" path={path} begin={`${-(i * seconds) / dots}s`} />
        </circle>
      ))}
    </g>
  )
}

function MetricsEdge({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps & { data?: EdgeData }) {
  // Curved, or structured: straight runs and right angles, easier to follow on a busy map.
  const [path, labelX, labelY] = data?.structured
    ? getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 10, offset: 18 })
    : getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  const tone = !data ? 'var(--faint)' : data.error_rate >= 0.05 ? 'var(--error)' : data.error_rate >= 0.01 ? 'var(--warn)' : 'var(--faint)'
  const line = LINE[data?.protocol ?? 'other']
  return (
    <>
      <BaseEdge path={path} interactionWidth={16} style={{ stroke: data?.hovered ? 'var(--primary)' : tone, strokeWidth: data?.hovered ? 2 : 1.25, opacity: data?.dim ? 0.1 : 0.85, strokeDasharray: line.dash, transition: 'opacity 300ms' }} />
      {/* gRPC, other RPC and brokers say so on the line itself; HTTP and databases need no label. */}
      {data && line.pill && !data.hovered && !data.dim && (
        <EdgeLabelRenderer>
          <div
            className={cn('num pointer-events-none absolute rounded-full border bg-background px-1.5 text-[10px] leading-[16px]', data.protocol === 'messaging' && 'border-dashed')}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              color: data.protocol === 'messaging' ? 'var(--s6)' : 'var(--s4)',
              borderColor: `color-mix(in oklab, ${data.protocol === 'messaging' ? 'var(--s6)' : 'var(--s4)'} 45%, transparent)`,
            }}
          >
            {data.label ?? LINE[data.protocol].label}
          </div>
        </EdgeLabelRenderer>
      )}
      <FlowDots path={path} perSecond={data && !data.dim ? data.calls / Math.max(1, data.seconds) : 0} color={data?.hovered ? 'var(--primary)' : data && data.error_rate >= 0.01 ? tone : 'var(--s1)'} />
      {data?.hovered && (
        <EdgeLabelRenderer>
          <div
            className="num pointer-events-none absolute rounded-[3px] border bg-background px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {data.label && <span className="text-foreground">{data.label}{data.detail ? ` ${data.detail}` : ''} · </span>}
            {compact(data.calls)} · p95 {duration(data.p95_ms)}
            {data.error_rate > 0 && <span className={data.error_rate >= 0.05 ? 'text-error' : 'text-warn'}> · {percent(data.error_rate)}</span>}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
