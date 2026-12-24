// What a recording says, apart from its picture: the pages, clicks, errors and console lines, in order.
// Opklar's script notes them in the recording as custom events; older recordings are read from rrweb's own.

export type RecordedEvent = { timestamp: number; type: number; data?: { href?: string; width?: number; height?: number; source?: number; type?: number; tag?: string; payload?: Record<string, string> } }
export type Request = { at: number; method: string; url: string; status: number; duration_ms: number; trace_id?: string }
export type PageError = { at: number; message: string }
export type Frustration = { at: number; kind: 'rage' | 'dead'; target: string; text: string; url: string }
export type Chunk = { started_at?: number; url?: string; events: RecordedEvent[]; requests?: Request[]; errors?: PageError[]; frustrations?: Frustration[] }
export type Line = { at: number; level: string; message: string }
/** How much a page hid. "text" is a recording from before strict: all text masked, but not images or addresses. */
export type Masking = 'strict' | 'text' | 'fields' | 'off'
export type Privacy = { masking: Masking; mask: string; block: string; console: string }
export type CrumbKind = 'page' | 'click' | 'rage' | 'dead' | 'error' | 'console' | 'request'
export type Crumb = { at: number; kind: CrumbKind; title: string; detail: string; trace_id?: string }
export type Recording = {
  events: RecordedEvent[]
  requests: Request[]
  errors: PageError[]
  frustrations: Frustration[]
  lines: Line[]
  pages: { at: number; href: string }[]
  crumbs: Crumb[]
  /** Stretches where the person did nothing: the player can skip them. */
  idle: { from: number; to: number }[]
  /** What the page hid. Null for a recording made before the script noted it. */
  privacy: Privacy | null
}

/** rrweb's event types and sources used here. */
const META = 4
const CUSTOM = 5
const INCREMENTAL = 3
const MOUSE = 2
const CLICK = 2
/** As rrweb's player: what a person does (moves, clicks, scrolls, resizes, types), and how long a pause is idle. */
const isAct = (e: RecordedEvent) => e.type === INCREMENTAL && (e.data?.source ?? 0) >= 1 && (e.data?.source ?? 0) <= 5
const IDLE_MS = 10_000

export const failed = (r: Request) => r.status === 0 || r.status >= 400

/** A path and query, without the site, for lists: "/cart?step=2". */
export function pathOf(url: string) {
  try {
    const u = new URL(url)
    return `${u.pathname}${u.search}`
  } catch {
    return url
  }
}

const maskingIn = (note: Record<string, string>): Masking => (note.masking === 'strict' || note.masking === 'off' ? note.masking : note.text === 'all' ? 'text' : 'fields')

export function readRecording(chunks: Chunk[]): Recording {
  const byTime = <T extends { at: number }>(items: T[]) => items.sort((a, b) => a.at - b.at)
  const events = chunks.flatMap((c) => c.events).sort((a, b) => a.timestamp - b.timestamp)
  const requests = byTime(chunks.flatMap((c) => c.requests ?? []))
  const errors = byTime(chunks.flatMap((c) => c.errors ?? []))
  const frustrations = byTime(chunks.flatMap((c) => c.frustrations ?? []))
  // Recordings from when Opklar was called Oriel say oriel.page.
  const notes = (tag: string) => events.filter((e) => e.type === CUSTOM && e.data?.tag?.replace(/^oriel/, 'opklar') === tag).map((e) => ({ at: e.timestamp, ...e.data!.payload }) as { at: number } & Record<string, string>)

  const privacyNote = notes('opklar.privacy').at(-1)
  const privacy = privacyNote ? { masking: maskingIn(privacyNote), mask: privacyNote.mask ?? '', block: privacyNote.block ?? '', console: privacyNote.console ?? '' } : null
  const pages = byTime([
    ...events.filter((e) => e.type === META && e.data?.href).map((e) => ({ at: e.timestamp, href: e.data!.href! })),
    ...notes('opklar.page').map((n) => ({ at: n.at, href: n.href ?? '' })),
    // Before the script noted address changes: where each chunk was sent from.
    ...(privacy ? [] : chunks.filter((c) => c.url && c.started_at).map((c) => ({ at: c.started_at!, href: c.url! }))),
  ]).filter((p, i, all) => p.href !== all[i - 1]?.href)
  const lines = notes('opklar.console').map((n) => ({ at: n.at, level: n.level ?? 'log', message: n.message ?? '' }))

  const noted = notes('opklar.click')
  // A click that was rage or dead is listed as that, once.
  const special = new Set(frustrations.map((f) => f.at))
  const clicks = noted.length
    ? noted.map((n) => ({ at: n.at, text: n.text ?? '', target: n.target ?? '' }))
    : events.filter((e) => e.type === INCREMENTAL && e.data?.source === MOUSE && e.data.type === CLICK).map((e) => ({ at: e.timestamp, text: '', target: '' }))

  const crumbs = byTime<Crumb>([
    ...pages.map((p, i) => ({ at: p.at, kind: 'page' as const, title: i === 0 ? 'Opened' : 'Went to', detail: pathOf(p.href) })),
    ...clicks.filter((c) => ![...special].some((at) => Math.abs(at - c.at) < 5)).map((c) => ({ at: c.at, kind: 'click' as const, title: c.text ? `Clicked “${c.text}”` : 'Clicked', detail: c.target })),
    ...frustrations.map((f) => ({ at: f.at, kind: f.kind, title: `${f.kind === 'rage' ? 'Rage clicks' : 'Dead click'}${f.text ? ` on “${f.text}”` : ''}`, detail: f.target })),
    ...errors.map((e) => ({ at: e.at, kind: 'error' as const, title: 'Error on the page', detail: e.message })),
    ...lines.filter((l) => l.level === 'error').map((l) => ({ at: l.at, kind: 'console' as const, title: 'Console error', detail: l.message })),
    ...requests.filter(failed).map((r) => ({ at: r.at, kind: 'request' as const, title: `${r.method} ${r.status || 'failed'}`, detail: pathOf(r.url), trace_id: r.trace_id })),
  ])

  const idle: Recording['idle'] = []
  if (events.length) {
    let last = events[0]!.timestamp
    for (const at of [...events.filter(isAct).map((e) => e.timestamp), events.at(-1)!.timestamp]) {
      if (at - last > IDLE_MS) idle.push({ from: last, to: at })
      last = at
    }
  }
  return { events, requests, errors, frustrations, lines, pages, crumbs, idle, privacy }
}

/** Marks on the timeline, close ones together: one per slot, coloured by the worst thing in it. */
const WORST: CrumbKind[] = ['error', 'request', 'console', 'rage', 'dead', 'page', 'click']
export function marks(crumbs: Crumb[], start: number, total: number, slots = 80) {
  const out = new Map<number, { at: number; kind: CrumbKind; items: Crumb[] }>()
  for (const c of crumbs) {
    const slot = Math.min(slots - 1, Math.max(0, Math.floor(((c.at - start) / Math.max(1, total)) * slots)))
    const m = out.get(slot)
    if (!m) out.set(slot, { at: c.at, kind: c.kind, items: [c] })
    else {
      m.items.push(c)
      if (WORST.indexOf(c.kind) < WORST.indexOf(m.kind)) Object.assign(m, { kind: c.kind, at: c.at })
    }
  }
  return [...out.values()]
}

/** Out of ten: how much happened in a session, for scanning a list. Doubling the events adds a step or two. */
export const activity = (s: { clicks: number; errors: number; requests: number }) => Math.min(10, Math.round(1.6 * Math.log2(1 + s.clicks + s.errors + s.requests / 5)))
