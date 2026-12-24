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
  g.setGraph({ rankdir: 'LR', nodesep: 18, edgesep: 36, ranksep: gap })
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
