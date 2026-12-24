import dagre from '@dagrejs/dagre'
import type { MapNode, NodeKind, Protocol, ServiceMap, ServiceSummary } from '../lib/api.ts'
import { duration, percent } from '../lib/format.ts'
import { type Handling, type Zone, zoneOf } from '../lib/health.ts'

export type Grouping = 'none' | 'namespace' | 'node'
/** The light of a part or a call, and why it is not green in two words. `fails`: for its errors, not for being slow. */
type Judged = { zone: Zone; fails: boolean; why: string }
export type Part = Judged & { node: MapNode; summary?: ServiceSummary; handles?: Handling & { calls: number; errors: number; perSecond: number } }
export type Call = Judged & ServiceMap['edges'][number] & { id: string; perSecond: number }
export type Graph = { parts: Part[]; calls: Call[] }
/** What the legend has picked out. Nothing in a list: all of them. */
export type Focus = { kinds: NodeKind[]; zones: Zone[]; protocols: Protocol[] }

const byId = <T extends { id: string }>(all: T[]) => [...all].sort((a, b) => (a.id < b.id ? -1 : 1))

function judge(kind: NodeKind, h: Handling | undefined, target?: number): Judged {
  const { zone } = h ? zoneOf(kind, h, target) : { zone: 'ok' as const }
  if (!h || zone === 'ok') return { zone, fails: false, why: '' }
  const fails = zoneOf(kind, { ...h, p95: 0 }, target).zone === zone
  return { zone, fails, why: fails ? `${percent(h.errorRate)} fail` : duration(h.p95) }
}

/**
 * Every part of the map and every call on it, with how they do: a part by its own entry spans if it sends any, else by
 * the calls made to it; a call by the target of what it calls. In one order, so the same map is laid out the same way.
 */
export function judged(map: ServiceMap, services: ServiceSummary[], seconds: number): Graph {
  const own = new Map(services.map((s) => [s.service, s]))
  const perSecond = (calls: number) => calls / Math.max(1, seconds)
  const parts = byId(map.nodes).map((node): Part => {
    const summary = own.get(node.id)
    const inbound = map.edges.filter((e) => e.target === node.id)
    const calls = inbound.reduce((n, e) => n + e.calls, 0)
    const errors = inbound.reduce((n, e) => n + e.errors, 0)
    const handles = summary
      ? { calls: summary.calls, errors: summary.errors, perSecond: summary.rate_per_second, errorRate: summary.error_rate, p95: summary.p95_ms }
      : calls ? { calls, errors, perSecond: perSecond(calls), errorRate: errors / calls, p95: Math.max(...inbound.map((e) => e.p95_ms)) } : undefined
    return { node, summary, handles, ...judge(node.kind, handles, summary?.apdex_threshold_ms) }
  })
  const kind = new Map(map.nodes.map((n) => [n.id, n.kind]))
  // A pair can talk more than one way (HTTP and gRPC): a line each.
  const calls = byId(map.edges.map((e) => ({ ...e, id: `${e.source}->${e.target}:${e.protocol}` }))).map((e): Call => ({
    ...e,
    perSecond: perSecond(e.calls),
    ...judge(kind.get(e.target) ?? 'service', { errorRate: e.error_rate, p95: e.p95_ms }, own.get(e.target)?.apdex_threshold_ms),
  }))
  return { parts, calls }
}

/**
 * What stays lit while the rest steps back: the chosen part with all it talks to, else what the legend's picks leave: parts
 * of the picked kinds and lights, and the calls to and from them. Picking only kinds of call lights the parts at their ends.
 */
export function lit({ parts, calls }: Graph, focus: Focus, chosen?: string) {
  if (chosen) {
    const own = calls.filter((c) => c.source === chosen || c.target === chosen)
    return { parts: new Set([chosen, ...own.flatMap((c) => [c.source, c.target])]), calls: new Set(own.map((c) => c.id)) }
  }
  const fits = <T>(picked: T[], value: T) => !picked.length || picked.includes(value)
  const lines = calls.filter((c) => fits(focus.protocols, c.protocol))
  const onlyLines = !!focus.protocols.length && !focus.kinds.length && !focus.zones.length
  const on = new Set(onlyLines ? lines.flatMap((c) => [c.source, c.target]) : parts.filter((p) => fits(focus.kinds, p.node.kind) && fits(focus.zones, p.zone)).map((p) => p.node.id))
  return { parts: on, calls: new Set(lines.filter((c) => on.has(c.source) || on.has(c.target)).map((c) => c.id)) }
}

/** How the whole map stands, in a few words: "search is slow", "2 of 14 need a look". */
export function standing(parts: Part[]): { tone: 'red' | 'amber' | 'green'; words: string } {
  const wrong = parts.filter((p) => p.zone !== 'ok')
  const tone = wrong.some((p) => p.zone === 'bad') ? 'red' : wrong.length ? 'amber' : 'green'
  if (wrong.length > 1) return { tone, words: `${wrong.length} of ${parts.length} need a look` }
  if (wrong[0]) return { tone, words: `${wrong[0].node.id} ${wrong[0].fails ? 'has errors' : 'is slow'}` }
  return { tone, words: parts.length === 1 ? 'Working' : `All ${parts.length} working` }
}

/** The Kubernetes namespace or node a part belongs to; one that runs on several nodes stands with the first of them. */
export const groupOf = (n: MapNode, grouping: Grouping) => (grouping === 'none' ? undefined : grouping === 'namespace' ? n.k8s?.namespaces[0] : [...(n.k8s?.nodes ?? [])].sort()[0])

/** The room a part takes: its circle at the top, 60 across, then its name and why it needs a look; and the way to the next column. */
export type Room = { width: number; height: number; gap: number }
export const ROOM: Room = { width: 144, height: 108, gap: 110 }
/** Closer together on a phone, where the whole map shows at half its size. */
export const NARROW: Room = { width: 126, height: 128, gap: 6 }

/**
 * Where each part stands (its top left corner), callers to the left of what they call and a group's members together; and
 * for a call that skips a column, the points where it passes between the parts of that column.
 */
export function layout({ parts, calls }: Graph, grouping: Grouping, { width, height, gap }: Room) {
  const g = new dagre.graphlib.Graph({ compound: grouping !== 'none' })
  // Greedy: where parts call each other in a ring, the one that calls most and is called least comes first.
  g.setGraph({ rankdir: 'LR', acyclicer: 'greedy', nodesep: 18, edgesep: 36, ranksep: gap })
  g.setDefaultEdgeLabel(() => ({}))
  for (const { node } of parts) {
    g.setNode(node.id, { width, height })
    const group = groupOf(node, grouping)
    if (group) g.setNode(`group:${group}`, {}).setParent(node.id, `group:${group}`)
  }
  for (const c of calls) g.setEdge(c.source, c.target)
  dagre.layout(g)
  // dagre bends a line in many places; those in a column of parts are where it has to pass between them.
  const columns = new Set(parts.map((p) => Math.round(g.node(p.node.id).x)))
  const between = (c: Call) =>
    (g.edge(c.source, c.target).points as { x: number; y: number }[])
      .filter(({ x }) => columns.has(Math.round(x)) && x > g.node(c.source).x + 1 && x < g.node(c.target).x - 1)
      // A little higher than halfway, as lines leave and arrive at the circles, which stand at the top of their rooms.
      .map(({ x, y }) => ({ x, y: y - 12 }))
  return {
    spots: new Map(parts.map(({ node: { id } }) => [id, { x: g.node(id).x - width / 2, y: g.node(id).y - height / 2 }])),
    via: new Map(calls.map((c) => [c.id, between(c)])),
  }
}

type Spot = { x: number; y: number }
/** How a line gets to the called: past the columns between, at these points; back, along a lane, when it stands to the left; or round the side of the column both stand in. */
export type Way = { past: Spot[]; lane?: number; beside?: boolean }

/** The height at which a line passes these parts without touching a circle or a name, with the least detour on its way from one height to another. */
function clear(parts: Spot[], from: number, to: number, height: number) {
  const free = (y: number) => parts.every((p) => y < p.y - 8 || y > p.y + height)
  const detour = (y: number) => Math.abs(y - from) + Math.abs(y - to)
  return [from, to, ...parts.flatMap((p) => [p.y - 10, p.y + height + 2])].filter(free).sort((a, b) => detour(a) - detour(b))[0]!
}

/** The way of every line: as laid out, or, where a part moved by hand is at its end or in its way, past what stands between now. */
export function ways(calls: Call[], places: ReturnType<typeof layout>, moved: Record<string, Spot>, { width, height }: Room): Map<string, Way> {
  const at = (id: string) => moved[id] ?? places.spots.get(id)!
  const all = [...places.spots.keys()].map(at)
  const byHand = Object.keys(moved).filter((id) => places.spots.has(id)).map(at)
  // Lines leave and arrive at the middle of the circles, 30 below the top of their rooms.
  const middle = (p: Spot) => p.y + 30
  return new Map(calls.map((c): [string, Way] => {
    const [from, to] = [at(c.source), at(c.target)]
    const across = to.x - from.x
    if (Math.abs(across) < 80) return [c.id, { past: [], beside: true }]
    if (across < 0) return [c.id, { past: [], lane: clear(all.filter((p) => p.x > to.x - width && p.x < from.x + width), middle(from), middle(to), height) }]
    const laidOut = places.via.get(c.id)!
    const inTheWay = byHand.some((p) => laidOut.some((v) => v.x > p.x && v.x < p.x + width && v.y > p.y - 8 && v.y < p.y + height))
    if (!moved[c.source] && !moved[c.target] && !inTheWay) return [c.id, { past: laidOut }]
    const columns: Spot[][] = []
    for (const p of all.filter((p) => p.x > from.x + width / 2 && p.x < to.x - width / 2).sort((a, b) => a.x - b.x)) {
      const last = columns.at(-1)
      if (last && p.x < last[0]!.x + width) last.push(p)
      else columns.push([p])
    }
    let y = middle(from)
    return [c.id, { past: columns.map((column) => ({ x: (column[0]!.x + column.at(-1)!.x + width) / 2, y: (y = clear(column, y, middle(to), height)) })) }]
  }))
}
