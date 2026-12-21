import dagre from '@dagrejs/dagre'
import { useNavigate } from '@tanstack/react-router'
import { Background, BaseEdge, Controls, EdgeLabelRenderer, type EdgeProps, getBezierPath, Handle, type Node, type NodeProps, Position, ReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Database, Network } from '@/components/icons'
import { useMemo, useState } from 'react'
import { Empty, ErrorBox, Loading, serviceColor } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { type ServiceMap, type ServiceSummary, useApi } from '@/lib/api'
import { compact, duration, percent, rate } from '@/lib/format'
import { iso } from '@/lib/time'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

type ServiceData = { label: string; kind: 'service' | 'database'; summary?: ServiceSummary }
type EdgeData = { calls: number; error_rate: number; p95_ms: number; seconds: number; hovered?: boolean }

// A bare number is pixels in React Flow 13; a percentage of the box keeps a margin at any size.
const FIT = { padding: '6%', maxZoom: 1.25 } as const
const NODE_W = 228
const NODE_H = 64

/** Left-to-right layered layout: callers to the left of what they call. */
function layout(map: ServiceMap) {
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'LR', nodesep: 24, ranksep: 64, marginx: 24, marginy: 24 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of map.nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H })
  for (const e of map.edges) g.setEdge(e.source, e.target)
  dagre.layout(g)
  return (id: string) => {
    const p = g.node(id)
    return { x: p.x - NODE_W / 2, y: p.y - NODE_H / 2 }
  }
}

export function ServiceMapPage() {
  const range = useTimeRange()
  const navigate = useNavigate()
  const { resolved } = useTheme()
  const window = { from: iso(range.from), to: iso(range.to) }
  const map = useApi<ServiceMap>('/v1/service-map', window, { refetchInterval: 30_000 })
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', window)
  const seconds = (range.to - range.from) / 1000
  // Edge numbers show on hover: printed on every edge at once they collide and bury the map.
  const [hovered, setHovered] = useState<string | null>(null)

  const { nodes, edges } = useMemo(() => {
    if (!map.data) return { nodes: [], edges: [] }
    const at = layout(map.data)
    const summary = new Map(services.data?.services.map((s) => [s.service, s]))
    return {
      nodes: map.data.nodes.map(
        (n): Node<ServiceData> => ({
          id: n.id,
          type: 'service',
          position: at(n.id),
          // Known up front, so the first fit to the view uses the real size rather than a default.
          width: NODE_W,
          height: NODE_H,
          data: { label: n.id, kind: n.type, summary: summary.get(n.id) },
          draggable: true,
        }),
      ),
      edges: map.data.edges.map((e) => ({
        id: `${e.source}->${e.target}`,
        source: e.source,
        target: e.target,
        type: 'metrics',
        data: { calls: e.calls, error_rate: e.error_rate, p95_ms: e.p95_ms, seconds, hovered: hovered === `${e.source}->${e.target}` } satisfies EdgeData,
      })),
    }
  }, [map.data, services.data, seconds, hovered])

  return (
    <>
      <PageBar title="Service map">
        <TimeRangePicker />
      </PageBar>
      <div className="p-4">
        <ErrorBox error={map.error} />
        {map.isLoading ? (
          <Loading />
        ) : nodes.length === 0 ? (
          <Empty icon={<Network className="size-5" />} title="No calls between services in this time range">
            The map is built from traces: a span whose parent is in another service is a call between them.
          </Empty>
        ) : (
          <div className="h-[calc(100svh-48px-32px)] overflow-hidden rounded-md border bg-panel">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={{ service: ServiceNode }}
              edgeTypes={{ metrics: MetricsEdge }}
              forceColorMode={resolved}
              fitView
              fitViewOptions={FIT}
              minZoom={0.3}
              proOptions={{ hideAttribution: true }}
              onEdgeMouseEnter={(_, e) => setHovered(e.id)}
              onEdgeMouseLeave={() => setHovered(null)}
              onNodeClick={(_, n) => n.data.kind === 'service' && navigate({ to: '/services/$service', params: { service: n.id } })}
            >
              <Background gap={20} size={1} color="var(--grid)" />
              <Controls showInteractive={false} position="bottom-right" />
            </ReactFlow>
          </div>
        )}
      </div>
    </>
  )
}

function ServiceNode({ data }: NodeProps<Node<ServiceData>>) {
  const s = data.summary
  const bad = s && s.error_rate >= 0.05
  const warn = s && s.error_rate >= 0.01
  return (
    <div
      className={cn('flex h-16 w-[228px] items-center gap-2.5 rounded-md border bg-card px-3 shadow-none', data.kind === 'service' && 'cursor-pointer hover:border-primary/60', bad ? 'border-error/60' : warn ? 'border-warn/50' : '')}
    >
      <Handle type="target" position={Position.Left} className="!size-1.5 !border-0 !bg-faint" />
      {data.kind === 'database' ? (
        <Database className="size-4 shrink-0 text-faint" />
      ) : (
        <span className="h-8 w-[3px] shrink-0 rounded-full" style={{ background: serviceColor(data.label) }} />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12.5px] font-medium">{data.label}</div>
        {s ? (
          <div className="num mt-1 flex gap-2.5 text-[11px] text-muted-foreground">
            <span>{rate(s.rate_per_second)}</span>
            <span className={bad ? 'text-error' : warn ? 'text-warn' : ''}>{percent(s.error_rate)}</span>
            <span>p95 {duration(s.p95_ms)}</span>
          </div>
        ) : (
          <div className="mt-1 text-[11px] text-faint">{data.kind === 'database' ? 'database' : 'no incoming spans'}</div>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="!size-1.5 !border-0 !bg-faint" />
    </div>
  )
}

function MetricsEdge({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps & { data?: EdgeData }) {
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  const tone = !data ? 'var(--faint)' : data.error_rate >= 0.05 ? 'var(--error)' : data.error_rate >= 0.01 ? 'var(--warn)' : 'var(--faint)'
  return (
    <>
      <BaseEdge path={path} interactionWidth={16} style={{ stroke: data?.hovered ? 'var(--primary)' : tone, strokeWidth: data?.hovered ? 2 : 1.25, opacity: 0.85 }} />
      {data?.hovered && (
        <EdgeLabelRenderer>
          <div
            className="num pointer-events-none absolute rounded-[3px] border bg-background px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {compact(data.calls)} · p95 {duration(data.p95_ms)}
            {data.error_rate > 0 && <span className={data.error_rate >= 0.05 ? 'text-error' : 'text-warn'}> · {percent(data.error_rate)}</span>}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
