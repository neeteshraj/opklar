'use client'

// The hero's picture of the product: Oriel's own Overview page, in its dark theme, as it looks on your server.
// Drawn live in the page (figures tick, sparklines move); every number is invented here and nothing is fetched.
import { useEffect, useRef, useState } from 'react'

const W = 1200
const H = 808
/** Phones see it at this width, cropped, rather than shrunk past reading. */
const MIN_WIDTH = 760

const AREAS = ['Observe', 'Systems', 'Monitor', 'Product', 'Pipeline']
const TABS = ['Overview', 'Services', 'Traces', 'Logs', 'Metrics', 'Exceptions', 'LLM']
const S = ['#8b7cff', '#22c3ff', '#ff9b4a', '#f472b6', '#4ade80', '#facc15', '#60a5fa', '#c9a27e']

type Service = { name: string; color: string; rate: number; errors: number; p95: string; bad?: boolean }
const SERVICES: Service[] = [
  { name: 'payments', color: S[2]!, rate: 41.2, errors: 0.0612, p95: '1.84s', bad: true },
  { name: 'checkout', color: S[0]!, rate: 128.4, errors: 0.0031, p95: '412ms' },
  { name: 'api-gateway', color: S[6]!, rate: 402.9, errors: 0.0012, p95: '96.0ms' },
  { name: 'search', color: S[1]!, rate: 233.7, errors: 0, p95: '88.4ms' },
  { name: 'inventory', color: S[4]!, rate: 96.1, errors: 0.0004, p95: '64.2ms' },
  { name: 'auth', color: S[3]!, rate: 188.0, errors: 0, p95: '31.0ms' },
  { name: 'notifications', color: S[5]!, rate: 12.6, errors: 0, p95: '210ms' },
  { name: 'web', color: S[7]!, rate: 512.3, errors: 0.0002, p95: '144ms' },
]
const ATTENTION: [string, string, string][] = [
  ['TypeError', 'payments · 38 events · cannot read properties of undefined (reading \u2019total\u2019)', 'regressed'],
  ['TimeoutError', 'checkout · 12 events · card-network /authorize timed out after 2000ms', 'new'],
  ['QueryFailedError', 'inventory · 4 events · deadlock detected while waiting for ShareLock', 'new'],
]

/** A day of something in 48 points: a daily shape, a little noise, and a twist of its own. */
function series(seed: number, shape: 'day' | 'spiky' | 'step') {
  return Array.from({ length: 48 }, (_, i) => {
    const day = Math.max(0.08, Math.sin(((i / 2 - 6 + (seed % 5) * 1.5) / 24) * Math.PI * 2) * 0.5 + 0.5)
    const noise = (((i + 1) * (seed + 7) * 9301 + 49297) % 233280) / 233280
    if (shape === 'spiky') return 0.15 + noise * 0.25 + (i % 11 === seed % 11 ? 0.7 : 0)
    if (shape === 'step') return i < 30 ? 0.2 + noise * 0.08 : 0.75 + noise * 0.1
    return day * (0.8 + noise * 0.3)
  })
}
const shift = (v: number[], seed: number) => [...v.slice(1), Math.max(0.05, v[v.length - 1]! * (0.9 + ((seed * 7919) % 100) / 500))]

function Spark({ values, color, width = 72, height = 26, area = true }: { values: number[]; color: string; width?: number; height?: number; area?: boolean }) {
  const max = Math.max(...values, 0.001)
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * width).toFixed(1)},${(height - (v / max) * (height - 2) - 1).toFixed(1)}`)
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {area && <path d={`M0,${height} L${pts.join(' L')} L${width},${height} Z`} fill={color} opacity=".14" />}
      <path d={`M${pts.join(' L')}`} fill="none" stroke={color} strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}

/** Small icons, in the console's thin style. */
const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
)
const ICONS: Record<string, string> = {
  Overview: 'M2.5 2.5h4.5v4.5h-4.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5h-4.5zM9 9h4.5v4.5H9z',
  Services: 'M3 3.5h10v3H3zM3 9.5h10v3H3zM5 5h.01M5 11h.01',
  Traces: 'M3 3v10M3 4.5h6M3 8h8M3 11.5h4',
  Logs: 'M4 2.5h6l2.5 2.5v8.5H4zM6 7h5M6 9.5h5M6 12h3',
  Metrics: 'M2.5 12.5l3.5-4 3 2.5 4.5-6',
  Exceptions: 'M8 2.5l5.5 10h-11zM8 6.5v3M8 11.2h.01',
  LLM: 'M4 5.5h8v6H4zM8 3v2.5M6.3 8.5h.01M9.7 8.5h.01',
  Requests: 'M2.5 8h2.5l1.5-4 3 8 1.5-4h2.5',
  'Error rate': 'M8 2.5l5.5 10h-11zM8 6.5v3',
  'p95 latency': 'M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM8 5v3l2 1.5',
  'Error logs': 'M4 2.5h6l2.5 2.5v8.5H4zM6 7h5M6 9.5h5',
}

export function ProductShot() {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const [cropped, setCropped] = useState(false)
  const [tilt, setTilt] = useState(1)
  const [tick, setTick] = useState(0)
  const [lines, setLines] = useState(() => ({
    requests: series(1, 'day'),
    errors: series(4, 'spiky'),
    p95: series(9, 'day').map((v, i) => v * 0.6 + (i % 13 === 5 ? 0.5 : 0)),
    exceptions: series(3, 'step'),
    logs: series(6, 'spiky'),
    services: SERVICES.map((_, k) => series(k + 2, (['spiky', 'day', 'day', 'step', 'day', 'spiky', 'step', 'day'] as const)[k]!)),
    p50: series(12, 'day').map((v) => v * 0.35),
    p99: series(14, 'spiky').map((v) => v * 1.4),
    rps: series(16, 'day'),
  }))
  const [hover, setHover] = useState<string | null>(null)

  // Fit the fixed-size picture to its column, and straighten it as it scrolls into view.
  useEffect(() => {
    const el = box.current!
    const fit = () => {
      setScale(Math.max(el.clientWidth, MIN_WIDTH) / W)
      setCropped(el.clientWidth < MIN_WIDTH)
    }
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const onScroll = () => {
      if (reduce) return setTilt(0)
      const r = el.getBoundingClientRect()
      setTilt(Math.min(1, Math.max(0, (r.top - innerHeight * 0.12) / (innerHeight * 0.6))))
    }
    onScroll()
    addEventListener('scroll', onScroll, { passive: true })
    return () => {
      ro.disconnect()
      removeEventListener('scroll', onScroll)
    }
  }, [])

  // Live: every two seconds a new point arrives on every line, as with the console's Live mode on.
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const t = setInterval(() => {
      setTick((n) => n + 1)
      setLines((l) => ({
        requests: shift(l.requests, 3),
        errors: shift(l.errors, 5),
        p95: shift(l.p95, 7),
        exceptions: shift(l.exceptions, 2),
        logs: shift(l.logs, 9),
        services: l.services.map((s, k) => shift(s, k + 11)),
        p50: shift(l.p50, 13),
        p99: shift(l.p99, 17),
        rps: shift(l.rps, 19),
      }))
    }, 2000)
    return () => clearInterval(t)
  }, [])

  const wobble = (base: number, k: number) => base * (1 + Math.sin(tick * 0.9 + k) * 0.035)

  return (
    <div className="shot-wrap" ref={box} style={{ height: H * scale, overflow: cropped ? 'hidden' : undefined }} aria-label="Oriel's Overview page: requests, error rate, p95 latency, exceptions and error logs, the services table and what needs attention" role="img">
      <div className="shot cs" style={{ width: W, height: H, transform: `scale(${scale}) perspective(2400px) rotateX(${tilt * 14}deg) translateY(${tilt * 24}px)` }}>
        <div className="shot-bar">
          <span className="dots"><i /><i /><i /></span>
          <span className="url">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 7V5a3 3 0 016 0v2h.5A1.5 1.5 0 0113 8.5v5A1.5 1.5 0 0111.5 15h-7A1.5 1.5 0 013 13.5v-5A1.5 1.5 0 014.5 7H5zm1.5 0h3V5a1.5 1.5 0 00-3 0v2z" fill="currentColor" /></svg>
            oriel.your-company.internal<span>/console/overview</span>
          </span>
          <span className="tools" aria-hidden="true">
            <svg viewBox="0 0 16 16"><path d="M8 3v7M5 7.5L8 10.5 11 7.5M3.5 13h9" /></svg>
            <svg viewBox="0 0 16 16"><path d="M8 3.5v9M3.5 8h9" /></svg>
            <svg viewBox="0 0 16 16"><path d="M5.5 5.5h7v7h-7zM3.5 10.5v-7h7" /></svg>
          </span>
        </div>
        <header className="cs-top">
          <span className="cs-brand"><img src="/icon.svg" alt="" width={16} height={16} />Oriel</span>
          <span className="cs-sep" />
          <span className="cs-project">Production <em>⇅</em></span>
          <nav className="cs-areas">
            {AREAS.map((a, i) => <span key={a} className={i === 0 ? 'on' : undefined}>{a}</span>)}
          </nav>
          <span className="cs-search">Search or jump to… <kbd>⌘K</kbd></span>
          <span className="cs-avatar">A</span>
        </header>
        <div className="cs-bar">
          <nav className="cs-tabs">
            {TABS.map((t, i) => (
              <span key={t} className={i === 0 ? 'on' : undefined}><Icon d={ICONS[t]!} />{t}</span>
            ))}
          </nav>
          <span className="cs-btn">◷ Last 24 hours ⌄</span>
          <span className="cs-btn sq">↻</span>
          <span className="cs-btn live"><i />Live</span>
        </div>
        <main className="cs-main">
          <div className="cs-kpis">
            <Kpi label="Requests" value={`${(wobble(1616.4, 1) / 1000).toFixed(2)}K/min`} hint="2.33M in this range" color={S[0]!} values={lines.requests} />
            <Kpi label="Error rate" value={`${(wobble(0.0021, 2) * 100).toFixed(2)}%`} hint="4,893 failed requests" color="#ff6b81" values={lines.errors} />
            <Kpi label="p95 latency" value={`${Math.round(wobble(412, 3))}ms`} hint="across all requests" color={S[2]!} values={lines.p95} />
            <Kpi label="Exceptions" value="54" hint="thrown in this range" color="#f3b546" values={lines.exceptions} badge="new" />
            <Kpi label="Error logs" value="1,206" hint="error and fatal" color="#f3b546" values={lines.logs} badge="new" />
          </div>
          <div className="cs-row">
            <section className="cs-panel">
              <div className="cs-ph"><b>Services</b><span>All services →</span></div>
              <div className="cs-table">
                <div className="cs-th"><span>↓</span><span>Service</span><span>Traffic</span><span>Requests</span><span>Errors</span><span>p95</span></div>
                {SERVICES.map((s, k) => (
                  <div key={s.name} className={`cs-tr${hover === s.name ? ' on' : ''}`} onMouseEnter={() => setHover(s.name)} onMouseLeave={() => setHover(null)}>
                    <span><i className={s.bad ? 'dot bad' : 'dot'} /></span>
                    <span className="svc"><i style={{ background: s.color }} />{s.name}</span>
                    <span><Spark values={lines.services[k]!} color={S[0]!} width={92} height={20} area={false} /></span>
                    <span className="num">{wobble(s.rate, k).toFixed(s.rate < 100 ? 2 : 1)}/min</span>
                    <span className={`num${s.errors >= 0.05 ? ' err' : s.errors >= 0.01 ? ' warn' : ''}`}>{s.errors ? `${(s.errors * 100).toFixed(2)}%` : '0%'}</span>
                    <span className="num">{s.p95}</span>
                  </div>
                ))}
              </div>
            </section>
            <section className="cs-panel">
              <div className="cs-ph"><b>Needs attention</b></div>
              <div className="cs-att">
                {ATTENTION.map(([type, text, badge]) => (
                  <div key={type}>
                    <span className="t"><Icon d={ICONS.Exceptions!} />{type}<em className={badge === 'regressed' ? 'reg' : undefined}>{badge}</em></span>
                    <span className="d">{text}</span>
                  </div>
                ))}
                <div className="cs-slo">
                  <span className="t">SLO · checkout availability<em className="burn">burning</em></span>
                  <span className="bar"><i style={{ width: '62%' }} /></span>
                  <span className="d">62% of the 30-day error budget left · 2.1× burn in the last hour</span>
                </div>
              </div>
            </section>
          </div>
          <div className="cs-row even">
            <Chart title="Latency" legend={[['p50', S[1]!], ['p95', S[0]!], ['p99', S[2]!]]} latest={['88.0ms', '402ms', '1.21s']} lines={[lines.p50, lines.p95, lines.p99]} />
            <Chart title="Throughput" legend={[['requests', S[0]!]]} latest={['26.9/s']} lines={[lines.rps]} area />
          </div>
        </main>
      </div>
    </div>
  )
}

function Kpi({ label, value, hint, color, values, badge }: { label: string; value: string; hint: string; color: string; values: number[]; badge?: string }) {
  return (
    <section className="cs-kpi">
      <span className="k"><Icon d={ICONS[label]!} />{label}{badge && <em>{badge}</em>}</span>
      <b>{value}</b>
      <span className="spark"><Spark values={values.slice(-24)} color={color} /></span>
      <span className="h">{hint}</span>
    </section>
  )
}

/** A panel with a time-series chart, as the service page draws them: a Latest legend over thin lines and a grid. */
function Chart({ title, legend, latest, lines, area }: { title: string; legend: [string, string][]; latest: string[]; lines: number[][]; area?: boolean }) {
  const w = 540
  const h = 120
  const max = Math.max(...lines.flat(), 0.001)
  const path = (v: number[]) => v.map((y, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(h - (y / max) * (h - 6) - 2).toFixed(1)}`).join(' L')
  return (
    <section className="cs-panel">
      <div className="cs-ph"><b>{title}</b></div>
      <div className="cs-chart">
        <div className="cs-legend">
          <span className="l">Latest</span>
          {legend.map(([name, color], k) => (
            <span key={name}><i style={{ background: color }} />{name} <b>{latest[k]}</b></span>
          ))}
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
          {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={w} y1={h * f} y2={h * f} />)}
          {lines.map((v, k) => (
            <g key={k}>
              {area && <path d={`M0,${h} L${path(v)} L${w},${h} Z`} fill={legend[k]![1]} opacity=".12" />}
              <path d={`M${path(v)}`} fill="none" stroke={legend[k]![1]} strokeWidth="1.3" vectorEffect="non-scaling-stroke" />
            </g>
          ))}
        </svg>
      </div>
    </section>
  )
}
