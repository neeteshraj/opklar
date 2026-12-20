/** Where a trace's time went, worked out from its spans alone. */
type Span = { span_id: string; parent_span_id: string; service: string; offset_ms: number; duration_ms: number }

const end = (s: Span) => s.offset_ms + s.duration_ms

/** Children of each span id; spans whose parent is missing hang off ''. */
function tree(spans: Span[]) {
  const ids = new Set(spans.map((s) => s.span_id))
  const children = new Map<string, Span[]>()
  for (const s of spans) {
    const parent = s.parent_span_id && ids.has(s.parent_span_id) ? s.parent_span_id : ''
    children.set(parent, [...(children.get(parent) ?? []), s])
  }
  return children
}

/**
 * Self time of every span: its duration less the time at least one of its children was running
 * (clipped to the span, so a child that outlives its parent counts only while the parent ran).
 */
export function selfTimes(spans: Span[]): Map<string, number> {
  const children = tree(spans)
  const out = new Map<string, number>()
  for (const s of spans) {
    const parts = (children.get(s.span_id) ?? [])
      .map((c) => [Math.max(c.offset_ms, s.offset_ms), Math.min(end(c), end(s))] as const)
      .filter(([a, b]) => b > a)
      .sort((x, y) => x[0] - y[0])
    let covered = 0
    let reach = s.offset_ms
    for (const [a, b] of parts) {
      if (b <= reach) continue
      covered += b - Math.max(a, reach)
      reach = b
    }
    out.set(s.span_id, Math.max(0, s.duration_ms - covered))
  }
  return out
}

/** Self time added up per service, largest first. */
export function timeByService(spans: Span[]): { service: string; ms: number }[] {
  const self = selfTimes(spans)
  const total = new Map<string, number>()
  for (const s of spans) total.set(s.service, (total.get(s.service) ?? 0) + (self.get(s.span_id) ?? 0))
  return [...total].map(([service, ms]) => ({ service, ms })).sort((a, b) => b.ms - a.ms)
}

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
