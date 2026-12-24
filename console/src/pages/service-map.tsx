import { useNavigate, useSearch } from '@tanstack/react-router'
import { BaseEdge, ControlButton, Controls, type Edge, EdgeLabelRenderer, type EdgeProps, type FitViewOptions, getBezierPath, getSmoothStepPath, Handle, type Node, type NodeChangeset, type NodeProps, Panel as FlowPanel, Position, ReactFlow, type ReactFlowInstance, useViewportStore } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { type CSSProperties, type KeyboardEvent, useCallback, useMemo, useRef, useState } from 'react'
import { AppWindow, Database, Globe, type Icon, ListOrdered, MemoryStick, Network, RotateCcw, Router, Server, X } from '@/components/icons'
import { Empty, ErrorBox, Segmented, State } from '@/components/kit'
import { PartSheet } from '@/components/service-map-sheet'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { type NodeKind, type Protocol, type ServiceMap, type ServiceSummary, useApi } from '@/lib/api'
import { duration, many, percent } from '@/lib/format'
import { gapFor, type Zone } from '@/lib/health'
import { useProjectId } from '@/lib/session'
import { useTheme } from '@/lib/theme'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'
import { type Call, type Focus, type Graph, groupOf, type Grouping, judged, layout, lit, NARROW, type Part, ROOM, type Room, standing, type Way, ways } from './service-map-graph'

type Lines = 'curved' | 'structured'
type Spots = Record<string, { x: number; y: number }>
type PartNode = Node<{ part: Part; dim: boolean }, 'part'>
type GroupNode = Node<{ name: string }, 'sheet'>
type CallEdge = Edge<{ call: Call; way: Way; lines: Lines; dim: boolean; told: boolean }, 'call'>

/** What each kind of part is called, and the icon that says so. */
const KINDS: Record<NodeKind, { icon: Icon; label: string }> = {
  service: { icon: Server, label: 'Service' },
  gateway: { icon: Router, label: 'Gateway' },
  frontend: { icon: AppWindow, label: 'Front end' },
  database: { icon: Database, label: 'Database' },
  cache: { icon: MemoryStick, label: 'Cache' },
  queue: { icon: ListOrdered, label: 'Queue' },
  external: { icon: Globe, label: 'External API' },
}
const CALLS: Record<Protocol, string> = { http: 'HTTP', grpc: 'gRPC', rpc: 'RPC', messaging: 'Messages', db: 'Queries', other: 'Other calls' }
const ZONES: { zone: Zone; label: string; circle: string }[] = [
  { zone: 'bad', label: 'Broken', circle: 'bg-red text-[#0c0e12]' },
  { zone: 'warn', label: 'Watch it', circle: 'bg-amber text-[#0c0e12]' },
  { zone: 'ok', label: 'Working', circle: 'bg-raised shadow-chosen ring-1 ring-bar' },
]
const circleOf = (zone: Zone) => ZONES.find((z) => z.zone === zone)!.circle
const ALL: Focus = { kinds: [], zones: [], protocols: [] }
/** The dots on the lines: how fast they go, in pixels a second, and their light on the way to what needs a look. */
const SPEED = 36
const DOTS: Partial<Record<Zone, string>> = { bad: 'var(--red)', warn: 'var(--amber)' }

/** Kept in this browser. Another key (another project, another grouping) has a value of its own. */
function useStored<T>(key: string, initial: T) {
  const read = (): { key: string; value: T } => ({ key, value: JSON.parse(localStorage.getItem(key) ?? 'null') ?? initial })
  const [stored, setStored] = useState(read)
  const now = stored.key === key ? stored : read()
  if (now !== stored) setStored(now)
  const set = (value: T) => {
    localStorage.setItem(key, JSON.stringify(value))
    setStored({ key, value })
  }
  return [now.value, set] as const
}

// The map is fitted into what the legend leaves of the canvas; and the sheet, which covers its right side, or the lower part of a narrow screen.
const wide = () => matchMedia('(min-width: 64rem)').matches
const fitted = (open: boolean): FitViewOptions => ({ maxZoom: 1.25, padding: { x: '24px', top: '16px', bottom: open && !wide() ? '64%' : '72px', ...(open && wide() && { right: '432px' }) } })

export function ServiceMapPage() {
  const range = useTimeRange('1h', '24h')
  const navigate = useNavigate()
  const { node: chosen } = useSearch({ strict: false }) as { node?: string }
  const { resolved } = useTheme()
  const project = useProjectId() ?? ''
  const during = { from: iso(range.from), to: iso(range.to) }
  const map = useApi<ServiceMap>('/v1/service-map', during, { refetchInterval: 30_000 })
  const services = useApi<{ services: ServiceSummary[] }>('/v1/services', during, { refetchInterval: 30_000 })
  const seconds = (range.to - range.from) / 1000
  const [lines, setLines] = useStored<Lines>('opklar.map-lines', 'curved')
  const [grouping, setGrouping] = useStored<Grouping>(`opklar.map-group.${project}`, 'none')
  // Parts moved by hand stay where they were put, the rest where the layout has them; each grouping has its own layout.
  const [moved, setMoved] = useStored<Spots>(`opklar.map-places.${project}.${grouping}`, {})
  const [focus, setFocus] = useState(ALL)
  const [told, setTold] = useState<string | null>(null)
  const flow = useRef<ReactFlowInstance<PartNode | GroupNode, CallEdge>>(null)
  const canvas = useRef<HTMLDivElement>(null)

  // Both answers, or none: until the targets of the services are in, a slow one would look well for a moment.
  const answered = !!services.data || !!services.error
  const graph = useMemo(() => (map.data && answered ? judged(map.data, services.data?.services ?? [], seconds) : null), [map.data, services.data, answered, seconds])
  const k8s = graph?.parts.some((p) => p.node.k8s) ?? false
  const grouped = k8s ? grouping : 'none'
  const [room] = useState(() => (matchMedia('(max-width: 40rem)').matches ? NARROW : ROOM))
  const places = useMemo(() => graph && layout(graph, grouped, room), [graph, grouped, room])
  const part = graph?.parts.find((p) => p.node.id === chosen)
  const failed = map.error ?? services.error
  const stand = graph?.parts.length ? standing(graph.parts) : null
  // Nothing is said to be well while an answer is missing.
  const state = failed && (!stand || stand.tone === 'green') ? { tone: 'grey' as const, words: 'Not everything could be checked' } : stand

  const nodes = useMemo(() => {
    if (!graph || !places) return []
    const on = lit(graph, focus, part?.node.id).parts
    const parts = graph.parts.map((p): PartNode => ({
      id: p.node.id,
      type: 'part',
      position: moved[p.node.id] ?? places.spots.get(p.node.id)!,
      // Known up front, so the first fit to the view uses the real size rather than a default.
      width: room.width,
      height: room.height,
      data: { part: p, dim: !on.has(p.node.id) },
      selected: p === part,
      zIndex: 1,
      className: 'group/part',
      ariaRole: 'button',
      domAttributes: { 'aria-pressed': p === part },
      ariaLabel: `${p.node.id}, ${KINDS[p.node.kind].label.toLowerCase()}${p.why && `, ${p.why}`}`,
    }))
    return [...sheets(parts, grouped, room), ...parts]
  }, [graph, places, moved, grouped, room, focus, part])

  const edges = useMemo(() => {
    if (!graph || !places) return []
    const on = lit(graph, focus, part?.node.id).calls
    const way = ways(graph.calls, places, moved, room)
    // The red ones last, so that they lie on top where lines share their way.
    return [...graph.calls].sort((a, b) => +(a.zone === 'bad') - +(b.zone === 'bad')).map((c): CallEdge => ({
      id: c.id,
      source: c.source,
      target: c.target,
      type: 'call',
      selectable: false,
      zIndex: 1,
      ariaLabel: `${c.source} to ${c.target}, ${figures(c)}`,
      data: { call: c, way: way.get(c.id)!, lines, dim: !on.has(c.id), told: told === c.id },
    }))
  }, [graph, places, moved, room, focus, part, lines, told])

  const choose = (id?: string) => {
    navigate({ to: '.', search: (s: Record<string, unknown>) => ({ ...s, node: id }) as never, replace: true })
    const at = flow.current
    const box = canvas.current
    if (!id || !graph || !at || !box) return
    // The map moves only when the part, or something it talks to, would be out of sight or under the sheet.
    const ids = [...lit(graph, ALL, id).parts]
    const { x, y, zoom } = at.getViewport()
    const b = at.getNodesBounds(ids)
    const inSight = b.x * zoom + x > 0 && b.y * zoom + y > 0 && (b.x + b.width) * zoom + x < box.clientWidth - (wide() ? 424 : 0) && (b.y + b.height) * zoom + y < box.clientHeight * (wide() ? 1 : 0.36)
    if (!inSight) at.fitView({ ...fitted(true), nodes: ids.map((i) => ({ id: i })), maxZoom: zoom, duration: 300 })
  }
  const onNodesChange = (changes: NodeChangeset<PartNode | GroupNode>) => {
    const all = changes.toArray()
    const spots = all.flatMap((c) => (c.type === 'position' && c.position ? [[c.id, c.position] as const] : []))
    if (spots.length) setMoved({ ...moved, ...Object.fromEntries(spots) })
    const picks = all.filter((c) => c.type === 'select')
    if (picks.length) choose(picks.find((c) => c.selected)?.id)
  }
  // Escape closes the sheet from anywhere on the page's canvas; Enter on the part already open goes on into the sheet.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      if (chosen) canvas.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(chosen)}"]`)?.focus()
      choose()
    } else if (e.key === 'Enter' && chosen && (e.target as HTMLElement).dataset.id === chosen) canvas.current?.querySelector<HTMLElement>('aside a, aside button')?.focus()
  }
  const tell = useCallback((e: { target: EventTarget }) => setTold((e.target as Element).closest<SVGElement>('.react-flow__edge')?.dataset.id ?? null), [])

  return (
    <div className="flex h-full flex-col">
      <PageBar title="Service map" state={state && <State tone={state.tone}>{state.words}</State>}>
        {k8s && (
          <Segmented
            label="Group by"
            value={grouping}
            onChange={setGrouping}
            options={[
              { value: 'none', label: 'No groups' },
              { value: 'namespace', label: 'Namespace' },
              { value: 'node', label: 'Node' },
            ]}
          />
        )}
        <Segmented
          label="Lines"
          value={lines}
          onChange={setLines}
          options={[
            { value: 'curved', label: 'Curved' },
            { value: 'structured', label: 'Straight' },
          ]}
        />
        <TimeRangePicker max="24h" />
      </PageBar>
      <div className="px-(--page-x) empty:hidden">
        <ErrorBox error={failed} />
      </div>
      <div ref={canvas} onKeyDownCapture={onKeyDown} className="relative min-h-96 flex-1" style={{ '--name': `${room.width + room.gap * 0.8}px` } as CSSProperties}>
        {!graph ? (
          !map.error && <Drawing />
        ) : !nodes.length ? (
          <Empty icon={<Network />} title="No calls between services in this time range">
            The map is drawn from traces: a span whose parent is in another service is a call between the two. Databases, caches, queues and other hosts are named by the spans of those who call them.
          </Empty>
        ) : (
          <ReactFlow
            // A new grouping is a new layout: start it fitted to the view.
            key={grouped}
            nodes={nodes}
            edges={edges}
            nodeTypes={NODES}
            edgeTypes={EDGES}
            onInit={(f) => {
              flow.current = f
            }}
            onNodesChange={onNodesChange}
            onEdgeClick={(_, e) => setTold(e.id)}
            onEdgeMouseEnter={(_, e) => setTold(e.id)}
            onEdgeMouseLeave={() => setTold(null)}
            onFocus={tell}
            onBlur={() => setTold(null)}
            nodesConnectable={false}
            // A click with an unsteady hand is still a click.
            nodeDragThreshold={4}
            selectNodesOnDrag={false}
            deleteKeyCode={null}
            selectionKeyCode={null}
            multiSelectionKeyCode={null}
            forceColorMode={resolved}
            fitView
            // Beside the sheet there is room for the whole map; above it, on a phone, for the part and what it talks to.
            fitViewOptions={part && !wide() ? { ...fitted(true), nodes: [...lit(graph, ALL, part.node.id).parts].map((id) => ({ id })) } : fitted(!!part)}
            minZoom={0.25}
            proOptions={{ hideAttribution: true }}
            ariaLabelConfig={{ 'node.a11yDescription.default': 'Enter opens its details, and Enter again goes into them. The arrow keys move it, Escape closes the details.', 'edge.a11yDescription.default': '' }}
          >
            <Arrow />
            <FlowPanel position="bottom-left" className={cn('!right-0 !m-0 flex items-center gap-4 px-(--page-x) pb-4', part && 'lg:pr-[27rem]')}>
              {/* An open part has the light to itself: the legend's picks wait until it is closed. */}
              {part ? <span className="mr-auto" /> : <Legend graph={graph} focus={focus} onFocus={setFocus} />}
              {!part && Object.values(focus).some((v) => v.length) && <Button variant="outline" size="icon-sm" aria-label="Clear what is picked" onClick={() => setFocus(ALL)}><X /></Button>}
              <Controls showInteractive={false} orientation="horizontal" fitViewOptions={fitted(!!part)} className="!static !m-0 shrink-0 overflow-hidden rounded-full bg-fill !shadow-none [&_button]:!size-8 [&_button]:!border-0 [&_button]:!bg-transparent [&_button]:!text-muted-foreground [&_button:hover]:!bg-fill-hover [&_button:hover]:!text-foreground [&_button:disabled]:opacity-45">
                {Object.keys(moved).length > 0 && <ControlButton aria-label="Reset layout" title="Put every part back where the layout has it" onClick={() => setMoved({})}><RotateCcw /></ControlButton>}
              </Controls>
            </FlowPanel>
          </ReactFlow>
        )}
        {part && graph && (
          <PartSheet
            part={part}
            kind={KINDS[part.node.kind].label}
            calls={graph.calls}
            range={range}
            onChoose={choose}
            onClose={() => choose()}
            className="max-lg:absolute max-lg:top-auto max-lg:max-h-[62%] lg:absolute lg:inset-y-0 lg:right-0 lg:h-auto lg:w-[25rem]"
          />
        )}
      </div>
    </div>
  )
}

const figures = (c: Call) => `${c.label ?? CALLS[c.protocol]}${c.detail ? ` ${c.detail}` : ''}, ${many(c.calls, 'call')}, p95 ${duration(c.p95_ms)}${c.error_rate > 0 ? `, ${percent(c.error_rate)} fail` : ''}`

/** A soft sheet behind the parts of each group, drawn round where they are now, so it follows those moved by hand. */
function sheets(parts: PartNode[], grouping: Grouping, room: Room): GroupNode[] {
  const names = new Set(parts.map((p) => groupOf(p.data.part.node, grouping)))
  return [...names].filter((name) => name !== undefined).map((name) => {
    const all = parts.filter((p) => groupOf(p.data.part.node, grouping) === name)
    const x = Math.min(...all.map((p) => p.position.x)) - 14
    const y = Math.min(...all.map((p) => p.position.y)) - 48
    return {
      id: `group:${name}`,
      type: 'sheet',
      position: { x, y },
      width: Math.max(...all.map((p) => p.position.x)) + room.width + 14 - x,
      height: Math.max(...all.map((p) => p.position.y)) + room.height + 24 - y,
      data: { name },
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: 0,
      style: { pointerEvents: 'none' },
    }
  })
}

/** The size of a name: larger on a map seen from afar, so that it can still be read there. */
const useNameSize = () => useViewportStore((s) => Math.round(Math.min(20, Math.max(14, 11.5 / s.transform[2]))))

const GroupSheet = ({ data }: NodeProps<GroupNode>) => <div className="size-full rounded-2xl bg-panel px-5 py-3 leading-[1.3] font-medium text-muted-foreground" style={{ fontSize: useNameSize() }}>{data.name}</div>

function Circle({ data: { part: { node, zone, why }, dim }, selected }: NodeProps<PartNode>) {
  const Icon = KINDS[node.kind].icon
  const size = useNameSize()
  const end = '!size-px !min-h-0 !min-w-0 !border-0 !bg-transparent'
  return (
    <div className={cn('flex flex-col items-center transition-opacity duration-200', dim && 'opacity-25')}>
      <div className={cn('relative grid size-15 place-items-center rounded-full outline-offset-3 outline-ring group-focus-visible/part:outline-2', circleOf(zone), selected && 'outline-2')}>
        <Icon className="size-6" />
        <Handle type="target" position={Position.Left} className={end} />
        <Handle type="source" position={Position.Right} className={end} />
      </div>
      <span style={{ fontSize: size }} className="mt-1.5 max-w-(--name) truncate leading-[1.35] font-medium [text-shadow:0_0_3px_var(--background),0_0_3px_var(--background),0_0_3px_var(--background)]" title={node.id}>{node.id}</span>
      {why && <span style={{ fontSize: size - 1 }} className={cn('num leading-[1.35] font-medium', zone === 'bad' ? 'text-error' : 'text-warn')}>{why}</span>}
    </div>
  )
}

/** A line from the right of one circle to the left of another, or as its way has it, and the middle of it. */
function drawn(from: { x: number; y: number }, to: { x: number; y: number }, { past, lane, beside }: Way, straight: boolean): [path: string, x: number, y: number] {
  // Beside or back, it keeps clear of the names, which are wider than their circles.
  const leg = { sourceX: from.x, sourceY: from.y, sourcePosition: Position.Right, targetX: to.x, targetY: to.y, targetPosition: Position.Left, borderRadius: 10, offset: 52 }
  if (beside) {
    const end = to.x + 60
    const far = Math.max(from.x, end) + 52
    const curved = `M${from.x},${from.y} C${far + 18},${from.y} ${far + 18},${to.y} ${end},${to.y}`
    return [straight ? getSmoothStepPath({ ...leg, targetX: end, targetPosition: Position.Right })[0] : curved, far, (from.y + to.y) / 2]
  }
  if (lane !== undefined) {
    const middle = (from.x + to.x) / 2
    const curved = `M${from.x},${from.y} C${from.x + 90},${from.y} ${from.x + 90},${lane} ${middle},${lane} S${to.x - 90},${to.y} ${to.x},${to.y}`
    return [straight ? getSmoothStepPath({ ...leg, centerY: lane })[0] : curved, middle, lane]
  }
  const stops = [from, ...past, to]
  const legs = stops.slice(1).map((stop, i) => {
    const part = { ...leg, sourceX: stops[i]!.x, sourceY: stops[i]!.y, targetX: stop.x, targetY: stop.y, offset: 18 }
    return straight ? getSmoothStepPath(part) : getBezierPath(part)
  })
  const [, x, y] = legs[legs.length >> 1]!
  // One line, not one for each leg: dashes and dots begin anew at every "move to".
  return [legs.map(([d], i) => (i ? d.replace(/^M[^A-Z]*/, '') : d)).join(' '), x, y]
}

/**
 * A call: the busier, the thicker, with dots on their way from caller to called, closer together too. Red on the way to
 * what is broken, amber dots to what is slow; dashed when it goes through a queue.
 */
function Line({ data, ...ends }: EdgeProps<CallEdge>) {
  const zoom = useViewportStore((s) => (data?.told ? s.transform[2] : 1))
  if (!data) return null
  const { call, dim, told } = data
  const [path, x, y] = drawn({ x: ends.sourceX, y: ends.sourceY }, { x: ends.targetX, y: ends.targetY }, data.way, data.lines === 'structured')
  const width = 1.25 + 0.5 * Math.log10(1 + call.perSecond * 60)
  const gap = gapFor(call.perSecond)
  return (
    <>
      <BaseEdge
        path={path}
        interactionWidth={16}
        markerEnd="url(#called)"
        style={{ stroke: call.zone === 'bad' ? 'var(--red)' : told ? 'var(--faint)' : 'var(--bar)', strokeWidth: told ? width + 0.75 : width, strokeDasharray: call.protocol === 'messaging' ? '5 4' : undefined, opacity: dim ? 0.2 : 1, transition: 'opacity 200ms' }}
      />
      <path
        d={path}
        className="flow-dots motion-reduce:hidden in-data-[motion=reduce]:hidden"
        style={{ '--gap': `${gap}px`, animationDuration: `${gap / SPEED}s`, stroke: DOTS[call.zone] ?? (told ? 'var(--foreground)' : 'var(--muted-foreground)'), opacity: dim ? 0 : 1, transition: 'opacity 200ms' } as CSSProperties}
      />
      {told && (
        <EdgeLabelRenderer>
          <div className="num pointer-events-none absolute z-10 rounded-md bg-foreground px-2.5 py-1.5 text-xs whitespace-nowrap text-background" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${1 / zoom})` }}>
            <div className="font-semibold">{call.source} to {call.target}</div>
            {figures(call)}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

/** Where a line arrives, for people who want less motion: the dots, which say so otherwise, are not drawn for them. */
const Arrow = () => (
  <svg className="absolute size-0" aria-hidden="true">
    <marker id="called" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
      <path d="M1 1 10 5 1 9Z" fill="var(--muted-foreground)" className="hidden motion-reduce:inline in-data-[motion=reduce]:inline" />
    </marker>
  </svg>
)

const NODES = { part: Circle, sheet: GroupSheet }
const EDGES = { call: Line }

/** What the circles and lines say, and a filter: a press on any of it lights only those. Picks add up; press again to drop one. */
function Legend({ graph, focus, onFocus }: { graph: Graph; focus: Focus; onFocus: (f: (f: Focus) => Focus) => void }) {
  const item = <K extends keyof Focus>(group: K, value: Focus[K][number], label: string, sample: React.ReactNode) => {
    const on = (focus[group] as string[]).includes(value)
    return (
      <Button
        key={value}
        variant={on ? 'default' : 'ghost'}
        size="xs"
        aria-pressed={on}
        className={cn('px-1.5 font-normal', !on && 'text-muted-foreground')}
        onClick={() => onFocus((f) => ({ ...f, [group]: on ? (f[group] as string[]).filter((v) => v !== value) : [...f[group], value] }))}
      >
        {sample} {label}
      </Button>
    )
  }
  const kinds = (Object.keys(KINDS) as NodeKind[]).filter((k) => graph.parts.some((p) => p.node.kind === k))
  const protocols = (Object.keys(CALLS) as Protocol[]).filter((p) => graph.calls.some((c) => c.protocol === p))
  return (
    <div role="toolbar" aria-label="Highlight on the map" className="scrollbar-thin mr-auto -ml-1.5 flex min-w-0 items-center gap-4 overflow-x-auto">
      <span className="flex">{ZONES.filter((z) => graph.parts.some((p) => p.zone === z.zone)).map((z) => item('zones', z.zone, z.label, <i className={cn('size-2.5 rounded-full', z.circle)} />))}</span>
      <span className="flex">{kinds.map((k) => { const { icon: Glyph, label } = KINDS[k]; return item('kinds', k, label, <Glyph className="size-3.5" />) })}</span>
      <span className="flex">{protocols.map((p) => item('protocols', p, CALLS[p], <svg className="size-4" aria-hidden="true"><line x2="16" y1="8" y2="8" stroke="currentColor" strokeWidth="1.5" strokeDasharray={p === 'messaging' ? '4 3' : undefined} /></svg>))}</span>
    </div>
  )
}

/** The map's place while its answers are on the way. */
const Drawing = () => (
  <svg viewBox="0 0 640 300" className="placeholder absolute inset-0 m-auto w-full max-w-4xl bg-transparent! px-(--page-x)" aria-busy aria-label="Loading the map">
    <path d="M60 150H580M190 150C255 150 255 50 320 50H450M190 150C255 150 255 250 320 250" fill="none" stroke="var(--fill)" strokeWidth="2" />
    {[[60, 150], [190, 150], [320, 50], [320, 150], [320, 250], [450, 50], [450, 150], [580, 150]].map(([cx, cy]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="24" fill="var(--fill)" />)}
  </svg>
)
