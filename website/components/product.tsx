'use client'

// The hero's picture of the product: the Oriel console as it looks on your own server, drawn live in the page
// (figures tick, requests arrive, bars answer the pointer). Every number is invented here; nothing is fetched.
import { useEffect, useRef, useState } from 'react'

const W = 1200
const MIN_WIDTH = 760
const NAV_WIDTH = 196
const H = 760
const SERVICES = [
  { name: 'checkout', color: '#7262ff' },
  { name: 'payments', color: '#9a8dff' },
  { name: 'search', color: '#c9c2ff' },
  { name: 'auth', color: '#4b3fd1' },
]
// A day of traffic in half hours: a quiet night, a morning climb, an afternoon peak.
const BARS = Array.from({ length: 48 }, (_, i) => {
  const h = (i / 2) % 24
  const day = Math.max(0.12, Math.sin(((h - 6) / 24) * Math.PI * 2) * 0.5 + 0.5) ** 1.4
  const wobble = 0.85 + ((i * 37) % 11) / 35
  return SERVICES.map((_, s) => Math.round(day * wobble * [42, 26, 18, 10][s]! * (1 + ((i + s * 7) % 5) / 12)))
})
const MAX = Math.max(...BARS.map((b) => b.reduce((a, c) => a + c, 0)))
const label = (i: number) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`

const ROUTES: [string, string, number, boolean][] = [
  ['checkout', 'POST /api/orders', 412, false],
  ['search', 'GET /v1/search?q=…', 88, false],
  ['payments', 'POST /authorize', 1840, true],
  ['auth', 'POST /session/refresh', 31, false],
  ['checkout', 'GET /cart/5f1e', 64, false],
  ['payments', 'POST /charges', 620, false],
  ['search', 'GET /v1/suggest', 42, false],
  ['checkout', 'PUT /cart/items', 133, false],
]
type Req = { id: number; service: string; route: string; ms: number; failed: boolean; at: number }

const NAV = ['Overview', 'Services', 'Traces', 'Logs', 'Metrics', 'Exceptions', 'LLM', 'Service map', 'Dashboards', 'Alerts']

export function ProductShot() {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const [tilt, setTilt] = useState(1)
  const [hover, setHover] = useState<number | null>(null)
  const [now, setNow] = useState(0)
  const [reqs, setReqs] = useState<Req[]>([])
  const [count, setCount] = useState(2_584_310)

  // Fit the fixed-size picture to its column, and straighten it as it scrolls into view.
  useEffect(() => {
    const el = box.current!
    // Phones see it larger, cropped to the main panel, rather than shrunk past reading.
    const fit = () => setScale(Math.max(el.clientWidth, MIN_WIDTH) / W)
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

  // Requests arrive, and the counter moves with them.
  useEffect(() => {
    let id = 0
    const start = Date.now()
    setReqs(ROUTES.slice(0, 6).map((r, i) => ({ id: id++, service: r[0], route: r[1], ms: r[2], failed: r[3], at: start - (i + 1) * 2300 })))
    setNow(start)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const t = setInterval(() => {
      const r = ROUTES[(Math.random() * ROUTES.length) | 0]!
      const ms = Math.round(r[2] * (0.6 + Math.random() * 0.9))
      setReqs((list) => [{ id: id++, service: r[0], route: r[1], ms, failed: r[3] && Math.random() < 0.6, at: Date.now() }, ...list].slice(0, 6))
      setCount((c) => c + 17 + ((Math.random() * 40) | 0))
    }, 1800)
    const clock = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearInterval(t)
      clearInterval(clock)
    }
  }, [])

  const slowest = Math.max(...reqs.map((r) => r.ms), 1)
  const color = (s: string) => SERVICES.find((x) => x.name === s)?.color ?? '#9a8dff'

  return (
    <div className="shot-wrap" ref={box} style={{ height: H * scale, overflow: scale > (box.current?.clientWidth ?? W) / W + 0.001 ? 'hidden' : undefined }} aria-label="The Oriel console: requests, error rate, latency and Apdex, with requests by service and live requests" role="img">
      <div className="shot" style={{ width: W, height: H, transform: `translateX(${scale > (box.current?.clientWidth ?? W) / W + 0.001 ? -NAV_WIDTH * scale : 0}px) scale(${scale}) perspective(2400px) rotateX(${tilt * 14}deg) translateY(${tilt * 24}px)` }}>
        <div className="shot-bar">
          <span className="dots"><i /><i /><i /></span>
          <span className="url">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 7V5a3 3 0 016 0v2h.5A1.5 1.5 0 0113 8.5v5A1.5 1.5 0 0111.5 15h-7A1.5 1.5 0 013 13.5v-5A1.5 1.5 0 014.5 7H5zm1.5 0h3V5a1.5 1.5 0 00-3 0v2z" fill="currentColor" /></svg>
            oriel.your-company.internal<span>/console/overview</span>
          </span>
        </div>
        <div className="shot-body">
          <aside className="shot-nav">
            <div className="shot-brand"><img src="/icon.svg" alt="" width={18} height={18} />Oriel</div>
            {NAV.map((n, i) => (
              <div key={n} className={i === 0 ? 'on' : undefined}>{n}</div>
            ))}
            <div className="shot-project">Production<br /><span>your servers · eu-west</span></div>
          </aside>
          <main className="shot-main">
            <header>
              <b>Overview</b>
              <span className="pill">Last 24 hours</span>
              <span className="pill live"><i />Live</span>
            </header>
            <div className="kpis">
              <Kpi dot="#9a8dff" label="Requests" value={count.toLocaleString('en-US')} delta="+12.4% vs previous 24h" />
              <Kpi dot="#3ecf8e" label="Success rate" value="99.21" unit="%" delta="+0.4 pts" good />
              <Kpi dot="#f2a33a" label="p95 latency" value="412" unit="ms" delta="−8.7% vs previous 24h" good />
              <Kpi dot="#7262ff" label="Apdex" value="0.96" delta="excellent · T = 500 ms" />
            </div>
            <div className="row">
              <section className="card chart">
                <div className="card-head">
                  <span>Requests by service</span>
                  <span className="legend">
                    {SERVICES.map((s) => (
                      <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>
                    ))}
                  </span>
                </div>
                <div className="bars" onMouseLeave={() => setHover(null)}>
                  {BARS.map((b, i) => (
                    <div key={i} className={`bar${hover === i ? ' on' : ''}`} onMouseEnter={() => setHover(i)} style={{ animationDelay: `${i * 18}ms` }}>
                      {[...b].reverse().map((v, k) => (
                        <span key={k} style={{ height: `${(v / MAX) * 100}%`, background: SERVICES[SERVICES.length - 1 - k]!.color }} />
                      ))}
                    </div>
                  ))}
                  {hover !== null && (
                    <div className="tip" style={{ left: `${Math.min(76, (hover / BARS.length) * 100)}%` }}>
                      <b>{label(hover)}</b>
                      {SERVICES.map((s, k) => (
                        <span key={s.name}><i style={{ background: s.color }} />{s.name}<em>{(BARS[hover]![k]! * 41).toLocaleString('en-US')}</em></span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="axis">{['00:00', '03:00', '06:00', '09:00', '12:00', '15:00', '18:00', '21:00', '24:00'].map((t, i) => <span key={i}>{t}</span>)}</div>
              </section>
              <div className="col">
                <section className="card errs">
                  <div className="card-head"><span>Errors by hour</span><b>1,204</b></div>
                  <div className="matrix">
                    {Array.from({ length: 24 }, (_, c) => {
                      const lit = Math.round(1 + 4 * Math.max(0, Math.sin((c / 24) * Math.PI * 2 - 1.2)) + ((c * 7) % 3) / 2)
                      return (
                        <div key={c}>
                          {Array.from({ length: 6 }, (_, r) => <i key={r} className={5 - r < lit ? 'on' : undefined} />)}
                        </div>
                      )
                    })}
                  </div>
                </section>
                <section className="card insights">
                  <div className="card-head"><span>Insights</span></div>
                  <p>p95 on <b>payments</b> rose <em>31%</em> after release <b>2026.12.3</b>.</p>
                  <p><b>card-network /authorize</b> caused <em>64%</em> of failures.</p>
                </section>
              </div>
            </div>
            <section className="card table">
              <div className="thead"><span>Status</span><span>Service</span><span>Operation</span><span>Latency</span><span>Started</span></div>
              {reqs.map((r) => (
                <div key={r.id} className="tr">
                  <span className="st"><i className={r.failed ? 'bad' : 'ok'} />{r.failed ? 'Failed' : 'OK'}</span>
                  <span><i className="sw" style={{ background: color(r.service) }} />{r.service}</span>
                  <span className="mono">{r.route}</span>
                  <span className="lat"><span><i style={{ width: `${Math.max(6, (r.ms / slowest) * 100)}%`, background: r.failed ? '#f0607a' : '#9a8dff' }} /></span>{r.ms >= 1000 ? `${(r.ms / 1000).toFixed(2)}s` : `${r.ms}ms`}</span>
                  <span className="ago">{Math.max(0, Math.round((now - r.at) / 1000))}s ago</span>
                </div>
              ))}
            </section>
          </main>
        </div>
      </div>
    </div>
  )
}

function Kpi({ dot, label, value, unit, delta, good }: { dot: string; label: string; value: string; unit?: string; delta: string; good?: boolean }) {
  return (
    <section className="card kpi">
      <span className="k"><i style={{ background: dot }} />{label}<em>•••</em></span>
      <b>{value}{unit && <small>{unit}</small>}</b>
      <span className={good ? 'd good' : 'd'}>{delta}</span>
    </section>
  )
}
