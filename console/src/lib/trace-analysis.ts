/** Where a trace's time went, worked out from its spans alone. */
type Span = { span_id: string; parent_span_id: string; service: string; offset_ms: number; duration_ms: number }
/** A span with what it says about itself. */
type Call = Span & { name: string; kind: string; attributes: Record<string, string> }
type Part = [from: number, to: number]

const end = (s: Span) => s.offset_ms + s.duration_ms

/** Children of each span id; spans whose parent is missing hang off ''. */
function tree<S extends Span>(spans: S[]) {
  const ids = new Set(spans.map((s) => s.span_id))
  const children = new Map<string, S[]>()
  for (const s of spans) {
    const parent = s.parent_span_id && ids.has(s.parent_span_id) ? s.parent_span_id : ''
    const siblings = children.get(parent)
    if (siblings) siblings.push(s)
    else children.set(parent, [s])
  }
  return children
}

/** Pieces of time, overlapping ones joined, in order. */
function joined(parts: Part[]): Part[] {
  const out: Part[] = []
  for (const [a, b] of [...parts].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1)
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}
const length = (parts: Part[]) => joined(parts).reduce((n, [a, b]) => n + b - a, 0)

/** The pieces of each span in which none of its children was running; a child that outlives its parent counts only while the parent ran. */
function ownParts(spans: Span[], children = tree(spans)): Map<string, Part[]> {
  const out = new Map<string, Part[]>()
  for (const s of spans) {
    const own: Part[] = []
    let reach = s.offset_ms
    for (const [a, b] of joined((children.get(s.span_id) ?? []).map((c): Part => [Math.max(c.offset_ms, s.offset_ms), Math.min(end(c), end(s))]).filter(([a, b]) => b > a))) {
      if (a > reach) own.push([reach, a])
      reach = b
    }
    if (end(s) > reach) own.push([reach, end(s)])
    out.set(s.span_id, own)
  }
  return out
}

/** Self time of every span: its duration less the time at least one of its children was running. */
export const selfTimes = (spans: Span[]) => new Map([...ownParts(spans)].map(([id, parts]) => [id, length(parts)]))

/** The database, queue or other system a span waited for, when that sends no spans of its own. */
const waitedFor = (s: Call, children: Map<string, Call[]>) => {
  const a = s.attributes
  return (s.kind === 'client' || s.kind === 'producer') && !children.has(s.span_id) && (a['server.address'] || a['net.peer.name'] || a['peer.service'] || a['messaging.destination.name'] || a['db.system.name'] || a['db.system'])
}

/** `waits`: it is a database or another system outside, waited for by one of the services. */
export type Place = { name: string; waits: boolean; ms: number; spans: Call[] }

/** Where the time was spent, largest first: in each service itself, and waiting for each system it calls. */
export function timeByPlace(spans: Call[]): Place[] {
  const children = tree(spans)
  const own = ownParts(spans, children)
  const places = new Map<string, Place & { parts: Part[] }>()
  for (const s of spans) {
    const outside = waitedFor(s, children)
    const name = outside || s.service
    const p = places.get(name) ?? { name, waits: !!outside, ms: 0, spans: [], parts: [] }
    p.spans.push(s)
    p.parts.push(...own.get(s.span_id)!)
    places.set(name, p)
  }
  return [...places.values()].map(({ parts, ...p }) => ({ ...p, ms: length(parts) })).sort((a, b) => b.ms - a.ms)
}

/** How a request came to a place: each place on the way once, from the start, and how long the request was there or beyond it. */
export function wayTo(spans: Call[], places: Place[], to: Place): { name: string; ms: number; spans: Call[] }[] {
  const byId = new Map(spans.map((s) => [s.span_id, s]))
  const placeOf = new Map(places.flatMap((p) => p.spans.map((s) => [s.span_id, p.name] as const)))
  const way = new Map<string, Call[]>([[to.name, to.waits ? to.spans : []]])
  let s: Call | undefined = to.spans.reduce((a, b) => (b.duration_ms > a.duration_ms ? b : a))
  for (; s; s = byId.get(s.parent_span_id)) {
    const name = placeOf.get(s.span_id)!
    // The outermost span of a place stands for all of them.
    if (name !== to.name || !to.waits) way.set(name, [s])
  }
  return [...way].map(([name, of]) => ({ name, spans: of, ms: length(of.map((x) => [x.offset_ms, end(x)])) })).sort((a, b) => a.spans[0]!.offset_ms - b.spans[0]!.offset_ms || b.ms - a.ms)
}

/**
 * One and the same call made again and again by one span, such as a query for every row of another: each run of at
 * least `least` of them, by the id of its first.
 */
export function repeats<S extends Call>(spans: S[], least = 5): Map<string, S[]> {
  const children = tree(spans)
  const out = new Map<string, S[]>()
  for (const siblings of children.values()) {
    let run: S[] = []
    for (const s of [...siblings].sort((a, b) => a.offset_ms - b.offset_ms)) {
      const same = run[0] && !children.has(s.span_id) && !children.has(run[0].span_id) && s.name === run[0].name && s.service === run[0].service
      if (same) run.push(s)
      else run = [s]
      if (run.length === least) out.set(run[0]!.span_id, run)
    }
  }
  return out
}

/** How long a run of calls took: the time at least one of them was running. */
export const lasting = (spans: Span[]) => length(spans.map((s) => [s.offset_ms, end(s)]))

/**
 * The critical path: the spans the trace's end waited on. From the root that ends last, walk back
 * from its end, each time into the child that finished last before that point, then on from that
 * child's start. Speeding up anything off this path does not shorten the trace.
 */
export function criticalPath(spans: Span[]): Set<string> {
  const children = tree(spans)
  const path = new Set<string>()
  const visit = (s: Span, until: number) => {
    path.add(s.span_id)
    let cursor = until
    for (const c of [...(children.get(s.span_id) ?? [])].sort((a, b) => end(b) - end(a))) {
      if (c.offset_ms >= cursor) continue
      visit(c, Math.min(end(c), cursor))
      cursor = c.offset_ms
    }
  }
  const root = (children.get('') ?? []).reduce<Span | undefined>((best, s) => (!best || end(s) > end(best) ? s : best), undefined)
  if (root) visit(root, end(root))
  return path
}
