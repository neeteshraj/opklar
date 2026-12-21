import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { Search, X, Zap } from '@/components/icons'
import { type Column, DataTable, Empty, ErrorBox, Loading, Panel } from '@/components/kit'
import { CodeBlock } from '@/components/setup'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, useApi } from '@/lib/api'
import { bytes, compact, duration, percent } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type FlameNode = { name: string; total: number; self: number; children: FlameNode[] }
type Types = { services: { service: string; types: { type: string; unit: string; total: number }[] }[] }

/** A profile's values in their own unit: CPU time, memory, or a count. */
export function unitFormat(unit: string) {
  if (unit === 'nanoseconds') return (v: number) => duration(v / 1e6)
  if (unit === 'bytes') return (v: number) => bytes(v)
  return (v: number) => compact(v)
}

/** Which profile type to open first: CPU time when there is one. */
const PREFERRED = ['cpu', 'process_cpu', 'samples', 'wall', 'alloc_space', 'inuse_space']

const ROW = 18
/** Frames narrower than this share of the view are not drawn. */
const MIN_WIDTH = 0.002

// Frames are coloured by their package or module, so one library reads as one colour. No gradients.
const HUES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)']
function hueOf(name: string) {
  const pkg = name.split(/[./:\\]| /)[0] ?? name
  let h = 0
  for (let i = 0; i < pkg.length; i++) h = (h * 31 + pkg.charCodeAt(i)) | 0
  return HUES[Math.abs(h) % HUES.length]!
}

type Placed = { node: FlameNode; depth: number; x: number; w: number }

/** The frames to draw: the focused frame spans the width, its ancestors above it full width too. */
function layout(path: FlameNode[]): Placed[] {
  const focus = path.at(-1)!
  const out: Placed[] = path.slice(0, -1).map((node, depth) => ({ node, depth, x: 0, w: 1 }))
  const walk = (n: FlameNode, depth: number, x: number) => {
    const w = n.total / focus.total
    if (w < MIN_WIDTH) return
    out.push({ node: n, depth, x, w })
    let cx = x
    for (const c of n.children) {
      walk(c, depth + 1, cx)
      cx += c.total / focus.total
    }
  }
  walk(focus, path.length - 1, 0)
  return out
}

/** Each function's own time, and the time of everything under it (counted once where it recurses). */
function functions(root: FlameNode) {
  const by = new Map<string, { name: string; self: number; total: number }>()
  const walk = (n: FlameNode, onPath: Set<string>) => {
    const f = by.get(n.name) ?? { name: n.name, self: 0, total: 0 }
    by.set(n.name, f)
    f.self += n.self
    const first = !onPath.has(n.name)
    if (first) f.total += n.total
    onPath.add(n.name)
    for (const c of n.children) walk(c, onPath)
    if (first) onPath.delete(n.name)
  }
  for (const c of root.children) walk(c, new Set())
  return [...by.values()]
}

export function FlameGraph({ root, format }: { root: FlameNode; format: (v: number) => string }) {
  const [path, setPath] = useState<FlameNode[]>([root])
  const [hover, setHover] = useState<FlameNode | null>(null)
  const [find, setFind] = useState('')
  // A new profile starts unzoomed.
  const current = path[0] === root ? path : [root]
  const placed = useMemo(() => layout(current), [current])
  const depth = Math.max(0, ...placed.map((p) => p.depth)) + 1
  const needle = find.trim().toLowerCase()
  const matched = needle ? placed.filter((p) => p.node.name.toLowerCase().includes(needle)).reduce((a, p) => a + (p.depth >= current.length - 1 ? p.node.self : 0), 0) : 0
  const shown = hover ?? current.at(-1)!

  const open = (p: Placed) => {
    if (p.depth < current.length - 1) setPath(current.slice(0, p.depth + 1))
    else {
      // The path from the focus down to this frame.
      const chain: FlameNode[] = []
      const seek = (n: FlameNode): boolean => n === p.node || n.children.some((c) => seek(c) && (chain.unshift(c), true))
      seek(current.at(-1)!)
      setPath([...current, ...chain])
    }
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
          <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a function" aria-label="Find a function" className="h-7 w-60 pl-7 text-[12px]" />
        </div>
        {needle && <span className="text-[12px] text-muted-foreground">Matching frames: {percent(matched / (current.at(-1)!.total || 1))} of this view, in their own time</span>}
        {current.length > 1 && (
          <button type="button" onClick={() => setPath([root])} className="text-[12px] text-muted-foreground hover:text-foreground">
            Reset zoom
          </button>
        )}
      </div>
      <div className="num min-h-5 truncate text-[12px]" aria-live="polite">
        <span className="text-foreground">{shown.name}</span>
        <span className="text-muted-foreground">
          {' '}· {format(shown.total)} total ({percent(shown.total / (root.total || 1))}) · {format(shown.self)} self
        </span>
      </div>
      <div className="relative w-full overflow-hidden rounded-md border bg-card" style={{ height: depth * ROW }} onPointerLeave={() => setHover(null)}>
        {placed.map((p) => {
          const dim = needle && !p.node.name.toLowerCase().includes(needle)
          const ancestor = p.depth < current.length - 1
          return (
            <button
              type="button"
              key={`${p.depth}:${p.x}:${p.node.name}`}
              title={p.node.name}
              onPointerEnter={() => setHover(p.node)}
              onClick={() => open(p)}
              className={cn('absolute truncate border-r border-b border-background px-1 text-left text-[11px] leading-[17px] text-foreground', ancestor && 'opacity-60', dim && 'opacity-25')}
              style={{ left: `${p.x * 100}%`, width: `${p.w * 100}%`, top: p.depth * ROW, height: ROW, background: `color-mix(in oklab, ${p.node === root ? 'var(--muted-foreground)' : hueOf(p.node.name)} 32%, var(--card))` }}
            >
              {p.w > 0.02 ? p.node.name : ''}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function ProfilesPage() {
  const search = useSearch({ from: '/profiles' })
  const navigate = useNavigate({ from: '/profiles' })
  const range = useTimeRange('1h', '7d')
  const window = { from: iso(range.from), to: iso(range.to) }
  const types = useApi<Types>('/v1/profiles/types', window)
  const services = types.data?.services ?? []
  const service = services.find((s) => s.service === search.service) ?? services[0]
  const type = service?.types.find((t) => t.type === search.type) ?? [...(service?.types ?? [])].sort((a, b) => rank(a.type) - rank(b.type))[0]
  const flame = useApi<{ unit: string; truncated: boolean; root: FlameNode }>(
    service && type ? '/v1/profiles/flame' : null,
    { ...window, service: service?.service ?? '', type: type?.type ?? '', ...(search.spans ? { spans: search.spans } : {}) },
  )
  const format = unitFormat(flame.data?.unit ?? type?.unit ?? '')
  const set = (patch: Record<string, string | undefined>) => navigate({ search: (s) => ({ ...s, ...patch }) })
  // The table: the heaviest 150 by their own time and by total, whichever way it is sorted.
  const fns = useMemo(() => {
    const all = flame.data ? functions(flame.data.root) : []
    const top = (k: 'self' | 'total') => [...all].sort((a, b) => b[k] - a[k]).slice(0, 150)
    return [...new Set([...top('self'), ...top('total')])]
  }, [flame.data])
  const whole = flame.data?.root.total || 1

  const columns: Column<(typeof fns)[number]>[] = [
    { key: 'name', header: 'Function', cell: (f) => <span className="num break-all text-[12px]">{f.name}</span> },
    { key: 'self', header: 'Self', cell: (f) => (f.self ? <span className="num">{format(f.self)} <span className="text-faint">{percent(f.self / whole)}</span></span> : <span className="text-faint">–</span>), sort: (f) => f.self, align: 'right', width: '170px' },
    { key: 'total', header: 'Total', cell: (f) => <span className="num">{format(f.total)} <span className="text-faint">{percent(f.total / whole)}</span></span>, sort: (f) => f.total, align: 'right', width: '170px' },
  ]

  return (
    <>
      <PageBar title="Profiles">
        <TimeRangePicker fallback="1h" max="7d" />
      </PageBar>
      <div className="grid gap-4 p-4">
        <ErrorBox error={types.error ?? flame.error} />
        {types.isLoading ? (
          <Loading rows={8} />
        ) : !service ? (
          <Setup />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <Select value={service.service} onValueChange={(v) => set({ service: v, type: undefined })}>
                <SelectTrigger size="sm" className="h-7 w-56 text-[12px]" aria-label="Service">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {services.map((s) => (
                    <SelectItem key={s.service} value={s.service} className="text-[12.5px]">{s.service}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={type?.type ?? ''} onValueChange={(v) => set({ type: v })}>
                <SelectTrigger size="sm" className="h-7 w-48 text-[12px]" aria-label="Profile type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {service.types.map((t) => (
                    <SelectItem key={t.type} value={t.type} className="text-[12.5px]">{t.type}{t.unit ? ` (${t.unit})` : ''}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {search.spans && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-[12px]">
                  Only under {search.trace ? (
                    <Link to="/traces/$traceId" params={{ traceId: search.trace }} className="num hover:underline">trace {search.trace.slice(0, 8)}</Link>
                  ) : (
                    `${search.spans.split(',').length} spans`
                  )}
                  <button type="button" aria-label="Show the whole service" onClick={() => set({ spans: undefined, trace: undefined })} className="text-muted-foreground hover:text-foreground">
                    <X className="size-3" />
                  </button>
                </span>
              )}
              <span className="ml-auto text-[12px] text-muted-foreground">Click a frame to zoom in; wider means more {type?.unit === 'bytes' ? 'memory' : 'time'}.</span>
            </div>
            <Panel title="Flame graph" bodyClassName="p-3">
              {flame.isLoading ? (
                <Loading rows={8} />
              ) : flame.data && flame.data.root.total > 0 ? (
                <>
                  <FlameGraph key={`${service.service}:${type?.type}:${search.spans ?? ''}`} root={flame.data.root} format={format} />
                  {flame.data.truncated && <p className="pt-2 text-[11.5px] text-faint">The 20,000 heaviest stacks are shown; narrow the time range to see the rest.</p>}
                </>
              ) : (
                <Empty icon={<Zap className="size-5" />} title="Nothing profiled here">No samples of this type in this period{search.spans ? ' under these spans' : ''}.</Empty>
              )}
            </Panel>
            {fns.length > 0 && (
              <Panel title="Functions" bodyClassName="p-0">
                <DataTable rows={fns} columns={columns} rowKey={(f) => f.name} initialSort={{ key: 'self', desc: true }} />
              </Panel>
            )}
          </>
        )}
      </div>
    </>
  )
}

const rank = (t: string) => {
  const i = PREFERRED.indexOf(t)
  return i === -1 ? PREFERRED.length : i
}

/** No profiles yet: how to send them with a Pyroscope SDK. */
function Setup() {
  const config = useQuery({ queryKey: ['auth-config'], queryFn: () => api<{ ingest_url: string }>('/v1/auth/config') })
  const url = `${config.data?.ingest_url ?? 'http://localhost:8080'}/pyroscope`
  return (
    <Panel bodyClassName="p-0">
      <Empty icon={<Zap className="size-5" />} title="No profiles yet">
        Oriel takes profiles from the Pyroscope SDKs (Go, Java, Python, Ruby, .NET, Node.js, Rust): point one at this server with an ingest key. In Go:
        <div className="mt-3 text-left">
          <CodeBlock
            code={`pyroscope.Start(pyroscope.Config{
  ApplicationName: "checkout",
  ServerAddress:   "${url}",
  AuthToken:       os.Getenv("ORIEL_INGEST_KEY"),
  ProfileTypes:    []pyroscope.ProfileType{pyroscope.ProfileCPU, pyroscope.ProfileAllocSpace, pyroscope.ProfileInuseSpace},
})`}
          />
        </div>
        <p className="mt-3">Add the OpenTelemetry span profiles integration to see each trace&apos;s own profile from its page.</p>
      </Empty>
    </Panel>
  )
}
