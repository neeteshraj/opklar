import { useEffect, useRef, useState } from 'react'

// The sign-in page's picture: a small shop's system, with one request at a time followed end to end through
// it while its trace builds up underneath, bar by bar, in step. Decorative: the page marks it inert.

type Kind = 'client' | 'gateway' | 'service' | 'database' | 'cache' | 'queue' | 'external'
const NODES: Record<string, { x: number; y: number; label: string; kind: Kind; figure: string }> = {
  client: { x: 20, y: 236, label: 'web and mobile', kind: 'client', figure: '1.4k users' },
  gateway: { x: 196, y: 236, label: 'gateway', kind: 'gateway', figure: '1.42k/s · 31ms' },
  checkout: { x: 376, y: 150, label: 'checkout', kind: 'service', figure: '212/s · 184ms' },
  catalog: { x: 376, y: 322, label: 'catalog', kind: 'service', figure: '1.1k/s · 22ms' },
  redis: { x: 560, y: 60, label: 'redis', kind: 'cache', figure: '3.8k/s · 0.4ms' },
  inventory: { x: 560, y: 170, label: 'inventory', kind: 'service', figure: '212/s · 41ms' },
  payments: { x: 560, y: 280, label: 'payments', kind: 'service', figure: '198/s · 96ms' },
  kafka: { x: 560, y: 400, label: 'orders.placed', kind: 'queue', figure: '198/s' },
  postgres: { x: 744, y: 120, label: 'postgres', kind: 'database', figure: '2.6k/s · 3ms' },
  stripe: { x: 744, y: 270, label: 'api.stripe.com', kind: 'external', figure: '198/s · 81ms' },
  notifications: { x: 744, y: 410, label: 'notifications', kind: 'service', figure: '198/s · 12ms' },
}
const W = 136
const H = 48
const COLOR: Record<Kind, string> = { client: 'var(--s7)', gateway: 'var(--s4)', service: 'var(--s1)', database: 'var(--s3)', cache: 'var(--s6)', queue: 'var(--s5)', external: 'var(--s2)' }

// Every connection, with how busy it is (dots in flight).
const EDGES: [string, string, number][] = [
  ['client', 'gateway', 5], ['gateway', 'checkout', 3], ['gateway', 'catalog', 5], ['checkout', 'redis', 3], ['checkout', 'inventory', 2],
  ['inventory', 'postgres', 2], ['checkout', 'payments', 2], ['payments', 'stripe', 2], ['checkout', 'kafka', 2], ['kafka', 'notifications', 2],
  ['catalog', 'redis', 4], ['catalog', 'postgres', 3],
]
// The request followed, hop by hop; each hop opens one span of the trace below.
const HOPS: [string, string][] = [
  ['client', 'gateway'], ['gateway', 'checkout'], ['checkout', 'redis'], ['checkout', 'inventory'], ['inventory', 'postgres'],
  ['checkout', 'payments'], ['payments', 'stripe'], ['checkout', 'kafka'], ['kafka', 'notifications'],
]
const SPANS = [
  { service: 'gateway', name: 'POST /api/checkout', start: 0, width: 100 },
  { service: 'checkout', name: 'place order', start: 4, width: 90 },
  { service: 'redis', name: 'GET cart:7f3', start: 7, width: 3 },
  { service: 'inventory', name: 'Reserve · gRPC', start: 12, width: 25 },
  { service: 'postgres', name: 'UPDATE stock', start: 18, width: 15 },
  { service: 'payments', name: 'Charge', start: 40, width: 38 },
  { service: 'api.stripe.com', name: 'POST /v1/charges', start: 44, width: 30 },
  { service: 'orders.placed', name: 'publish', start: 81, width: 4 },
  { service: 'notifications', name: 'send receipt', start: 86, width: 10 },
]
const SPAN_COLOR = ['var(--s4)', 'var(--s1)', 'var(--s6)', 'var(--s1)', 'var(--s3)', 'var(--s1)', 'var(--s2)', 'var(--s5)', 'var(--s1)']

const HOP_MS = 720
const HOLD_MS = 2200

const edgePath = (a: string, b: string) => {
  const s = NODES[a]!
  const t = NODES[b]!
  const x1 = s.x + W
  const y1 = s.y + H / 2
  const x2 = t.x
  const y2 = t.y + H / 2
  const bend = (x2 - x1) * 0.5
  return `M${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`
}
const traceId = () => Array.from({ length: 4 }, () => Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0')).join('')

export function RequestJourney() {
  const still = typeof matchMedia !== 'undefined' && (matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce')
  // Which hop the request is on (HOPS.length once it is done), and the trace it belongs to.
  const [hop, setHop] = useState(still ? HOPS.length : 0)
  const [trace, setTrace] = useState(traceId)
  const comet = useRef<SVGGElement>(null)
  const paths = useRef<(SVGPathElement | null)[]>([])

  useEffect(() => {
    if (still) return
    let frame = 0
    let started = performance.now()
    const run = (now: number) => {
      // A frame's timestamp can come from just before the moment the run began.
      const elapsed = Math.max(0, now - started)
      const i = Math.floor(elapsed / HOP_MS)
      if (i < HOPS.length) {
        const path = paths.current[i]
        if (path && comet.current) {
          const len = path.getTotalLength()
          const p = path.getPointAtLength(len * Math.min(1, (elapsed - i * HOP_MS) / (HOP_MS * 0.82)))
          comet.current.setAttribute('transform', `translate(${p.x} ${p.y})`)
          comet.current.style.opacity = '1'
        }
        setHop((h) => (h === i ? h : i))
      } else {
        if (comet.current) comet.current.style.opacity = '0'
        setHop(HOPS.length)
        if (elapsed > HOPS.length * HOP_MS + HOLD_MS) {
          // The next request: a new trace from the top.
          started = now
          setTrace(traceId())
          setHop(0)
        }
      }
      frame = requestAnimationFrame(run)
    }
    const onVisibility = () => {
      cancelAnimationFrame(frame)
      if (!document.hidden) {
        started = performance.now()
        setHop(0)
        frame = requestAnimationFrame(run)
      }
    }
    frame = requestAnimationFrame(run)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [still])

  const reached = new Set(HOPS.slice(0, Math.min(hop + 1, HOPS.length)).flat())
  const current = hop < HOPS.length ? HOPS[hop]![1] : null
  const onPath = new Set(HOPS.slice(0, Math.min(hop + 1, HOPS.length)).map(([a, b]) => `${a}>${b}`))

  return (
    <div className="relative">
      <svg viewBox="0 50 900 420" className="w-full overflow-visible">
        {EDGES.map(([a, b, busy]) => {
          const d = edgePath(a, b)
          const lit = onPath.has(`${a}>${b}`)
          return (
            <g key={`${a}-${b}`}>
              <path d={d} fill="none" stroke={lit ? 'var(--primary)' : 'var(--border)'} strokeWidth={lit ? 1.8 : 1.2} strokeOpacity={lit ? 0.9 : 1} className="transition-[stroke] duration-300" />
              <g className="flow-dots">
                {Array.from({ length: busy }, (_, k) => (
                  <circle key={k} r="1.7" fill="var(--faint)" opacity="0.7">
                    <animateMotion dur={`${3.6 - busy * 0.3}s`} repeatCount="indefinite" path={d} begin={`${-(k * (3.6 - busy * 0.3)) / busy}s`} />
                  </circle>
                ))}
              </g>
            </g>
          )
        })}
        {/* Hidden copies of the hops' paths, for measuring where the request is along each. */}
        {HOPS.map(([a, b], i) => (
          <path key={`hop-${a}-${b}`} ref={(el) => { paths.current[i] = el }} d={edgePath(a, b)} fill="none" stroke="none" />
        ))}
        {Object.entries(NODES).map(([id, n]) => {
          const lit = reached.has(id)
          const here = current === id
          return (
            <g key={id} transform={`translate(${n.x} ${n.y})`}>
              {here && <rect x="-5" y="-5" width={W + 10} height={H + 10} rx="14" fill="none" stroke="var(--primary)" strokeOpacity="0.35" className="journey-ring" />}
              <rect width={W} height={H} rx="10" fill="var(--card)" stroke={lit ? 'var(--primary)' : 'var(--border)'} strokeWidth={lit ? 1.4 : 1} strokeDasharray={n.kind === 'external' ? '4 3' : undefined} className="transition-[stroke] duration-300" />
              <rect x="10" y="12" width="24" height="24" rx="6" fill={COLOR[n.kind]} fillOpacity="0.16" />
              <circle cx="22" cy="24" r="4.5" fill={COLOR[n.kind]} />
              <text x="42" y="21" fontSize="11.5" fontWeight="600" fill="var(--foreground)" fontFamily="var(--font-sans)">{n.label}</text>
              <text x="42" y="36" fontSize="9.5" fill="var(--muted-foreground)" fontFamily="var(--font-mono)">{n.figure}</text>
              <rect x="10" y={H - 3} width={W - 20} height="1.5" rx="0.75" fill="var(--ok)" fillOpacity="0.7" />
            </g>
          )
        })}
        <g ref={comet} style={{ opacity: 0 }}>
          <circle r="10" fill="var(--primary)" opacity="0.18" />
          <circle r="4.2" fill="var(--primary)" />
          <circle r="1.8" fill="var(--primary-foreground)" />
        </g>
      </svg>
      {/* The trace sits under the map, tucked into its empty lower-left edge. */}
      <div className="relative -mt-8 w-[58%] min-w-[380px] rounded-xl border bg-card p-4 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.7)]">
        <div className="mb-3 flex items-center gap-2 text-[12px] whitespace-nowrap">
          <span className={`size-2 rounded-full ${hop >= HOPS.length ? 'bg-ok' : 'animate-pulse bg-primary motion-reduce:animate-none'}`} />
          <span className="font-medium">POST /api/checkout</span>
          <span className="num truncate text-faint">{trace}</span>
          <span className="num ml-auto text-muted-foreground">{hop >= HOPS.length ? '248 ms · 9 spans' : `${Math.min(hop + 1, SPANS.length)} of 9 spans`}</span>
        </div>
        <ol className="grid gap-1">
          {SPANS.map((s, i) => {
            const shown = i <= hop
            return (
              <li key={s.service + s.name} className="grid grid-cols-[92px_1fr] items-center gap-2">
                <span className={`num truncate text-[10.5px] transition-colors duration-300 ${shown ? 'text-muted-foreground' : 'text-transparent'}`}>{s.service}</span>
                <span className="relative h-[14px]">
                  <span
                    className="absolute inset-y-0 flex items-center overflow-hidden rounded-[4px] text-[9.5px] whitespace-nowrap text-white/95 transition-[width,opacity] duration-700 ease-out"
                    style={{ left: `${s.start}%`, width: shown ? `${s.width}%` : '0%', opacity: shown ? 1 : 0, paddingInline: shown && s.width > 14 ? 6 : 0, background: SPAN_COLOR[i] }}
                  >
                    {s.width > 14 && s.name}
                  </span>
                </span>
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}
