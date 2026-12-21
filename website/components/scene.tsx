'use client'

// One checkout request drawn four ways (the Oriel mark, a waterfall, a flame graph, a service map),
// morphing as you scroll. Everything is computed in the browser; nothing is fetched or sent.
import { useEffect, useRef, useState } from 'react'

type Span = { id: number; service: string; name: string; parent: number; start: number; dur: number; failed: boolean; depth: number; lane: number }
type RGB = number[]
type Box = { x: number; y: number; w: number; h: number; r: number; c: RGB; row?: number; rowH?: number; label?: number }
type Node = { cx: number; cy: number; x: number; y: number; w: number; h: number; mine: Span[] }
type Region = { x: number; y: number; w: number; h: number }

const COLORS: Record<string, string> = {
  web: '#8b7bff', gateway: '#5b8cff', checkout: '#3cc7f5', inventory: '#3ecf8e', payments: '#f2a33a',
  notify: '#e879f9', postgres: '#a3e635', redis: '#f472b6', kafka: '#94a3b8',
}
const ERROR = '#f0607a'
// [service, name, parent, start ms, duration ms, failed]
const RAW: [string, string, number, number, number, boolean?][] = [
  ['web', 'GET /checkout', -1, 0, 420],
  ['gateway', 'POST /api/orders', 0, 8, 398],
  ['checkout', 'PlaceOrder', 1, 14, 386],
  ['checkout', 'auth.verify', 2, 18, 22],
  ['redis', 'GET session', 3, 21, 4],
  ['inventory', 'Reserve', 2, 44, 96],
  ['postgres', 'SELECT stock', 5, 50, 18],
  ['postgres', 'UPDATE stock', 5, 72, 26],
  ['redis', 'DEL sku:4411', 5, 101, 4],
  ['kafka', 'produce inventory.reserved', 5, 110, 10],
  ['payments', 'Charge', 2, 146, 192],
  ['payments', 'risk.score', 10, 150, 38],
  ['redis', 'GET risk:user', 11, 154, 3],
  ['payments', 'POST /authorize', 10, 194, 40, true],
  ['payments', 'POST /authorize (retry)', 10, 240, 78],
  ['postgres', 'INSERT payments', 10, 322, 13],
  ['checkout', 'order.create', 2, 342, 40],
  ['postgres', 'INSERT orders', 16, 345, 19],
  ['postgres', 'INSERT order_items', 16, 366, 11],
  ['redis', 'SET order:9921', 2, 384, 3],
  ['kafka', 'produce order.placed', 2, 388, 7],
  ['notify', 'consume order.placed', 20, 396, 22],
  ['notify', 'email.render', 21, 399, 11],
  ['web', 'render receipt', 0, 404, 14],
  ['postgres', 'SELECT price', 2, 30, 12],
]
const TOTAL = 420
const raw: Span[] = RAW.map(([service, name, parent, start, dur, failed], id) => ({ id, service, name, parent, start, dur, failed: !!failed, depth: 0, lane: 0 }))
// Depth-first, children by start time: the waterfall's row order.
const spans: Span[] = []
const walk = (p: number, depth: number) =>
  raw.filter((s) => s.parent === p).sort((a, b) => a.start - b.start).forEach((s) => {
    s.depth = depth
    spans.push(s)
    walk(s.id, depth + 1)
  })
walk(-1, 0)
const N = spans.length
// Flame lanes: the first row under the parent where nothing else runs at the same time.
const used: [number, number][][] = []
for (const s of spans) {
  let row = s.parent >= 0 ? raw[s.parent].lane + 1 : 0
  while (used[row]?.some(([a, b]) => s.start < b && s.start + s.dur > a)) row++
  ;(used[row] ??= []).push([s.start, s.start + s.dur])
  s.lane = row
}
const LANES = used.length

const rgb = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const mix = (a: RGB, b: RGB, t: number): RGB => a.map((v, i) => v + (b[i] - v) * t)
const css = (c: RGB, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`
const LOGO = ['#22c3ff', '#4e74f8', '#8b3dff'].map(rgb)
const logoAt = (t: number) => (t < 0.5 ? mix(LOGO[0], LOGO[1], t * 2) : mix(LOGO[1], LOGO[2], (t - 0.5) * 2))
const colorOf = (s: Span) => rgb(s.failed ? ERROR : COLORS[s.service])
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

// The mark's eight bars in its 32-unit box, split into as many pieces as the trace has spans.
const BARS = [[10.29, 2.8, 11.42], [5.22, 7.48, 21.56], [3.41, 12.16, 6.15], [22.44, 12.16, 6.15], [3.41, 16.84, 6.15], [22.44, 16.84, 6.15], [5.22, 21.52, 21.56], [10.29, 26.2, 11.42]]
const PIECES = [3, 6, 2, 2, 2, 2, 5, 3]
const WEIGHTS = [1.3, 0.8, 1.1, 0.7, 1.4, 0.9]
function markLayout(R: Region): Box[] {
  const size = Math.min(R.w, R.h) * (R.w > 700 ? 0.9 : 0.86)
  const u = size / 32
  const ox = R.x + (R.w - size) / 2
  const oy = R.y + (R.h - size) / 2
  const out: Box[] = []
  BARS.forEach(([x, y, w], b) => {
    const k = PIECES[b]
    const ws = Array.from({ length: k }, (_, i) => WEIGHTS[(i + b) % WEIGHTS.length])
    const sum = ws.reduce((a, c) => a + c, 0)
    const gap = 0.45
    let cx = x
    for (const wi of ws) {
      const pw = ((w - gap * (k - 1)) * wi) / sum
      const t = ((cx + pw / 2 - 5) * 22 + (y + 1.5 - 2.5) * 27) / (22 * 22 + 27 * 27)
      out.push({ x: ox + cx * u, y: oy + y * u, w: pw * u, h: 3 * u, r: 1.5 * u, c: logoAt(clamp(t)) })
      cx += pw + gap
    }
  })
  return out
}
function waterfallLayout(R: Region): Box[] {
  const label = Math.min(190, R.w * 0.34)
  const rowH = Math.min(22, (R.h * 0.92) / N)
  const top = R.y + (R.h - rowH * N) / 2
  const span = R.w - label
  return spans.map((s, i) => ({ x: R.x + label + (s.start / TOTAL) * span, y: top + i * rowH + rowH * 0.22, w: Math.max(2, (s.dur / TOTAL) * span), h: rowH * 0.56, r: 2, c: colorOf(s), row: top + i * rowH, rowH, label }))
}
function flameLayout(R: Region): Box[] {
  const laneH = Math.min(26, (R.h * 0.92) / LANES)
  const top = R.y + (R.h - laneH * LANES) / 2
  return spans.map((s) => ({ x: R.x + (s.start / TOTAL) * R.w, y: top + s.lane * laneH, w: Math.max(2, (s.dur / TOTAL) * R.w - 1), h: laneH - 3, r: 2, c: colorOf(s) }))
}
// Columns left to right, so every edge runs forwards: caller, then callee.
const NODES: Record<string, [number, number]> = { web: [0, 0.48], gateway: [0.21, 0.48], checkout: [0.42, 0.48], inventory: [0.69, 0.12], payments: [0.69, 0.5], kafka: [0.69, 0.88], redis: [1, 0.1], postgres: [1, 0.46], notify: [1, 0.88] }
const EDGES = [...new Set(spans.filter((s) => s.parent >= 0 && raw[s.parent].service !== s.service).map((s) => `${raw[s.parent].service}>${s.service}`))].map((e) => e.split('>'))
function mapLayout(R: Region): { boxes: Box[]; nodes: Record<string, Node> } {
  const card = Math.min(100, R.w * 0.14)
  const barH = Math.max(3, Math.min(6, R.h / 70))
  const nodes: Record<string, Node> = {}
  for (const [svc, [nx, ny]] of Object.entries(NODES)) {
    const mine = spans.filter((s) => s.service === svc)
    const h = mine.length * (barH + 3) + 14
    const cx = R.x + card / 2 + nx * (R.w - card)
    const cy = R.y + 20 + ny * (R.h - 60)
    nodes[svc] = { cx, cy, x: cx - card / 2, y: cy - h / 2, w: card, h, mine }
  }
  const boxes = spans.map((s) => {
    const n = nodes[s.service]
    const i = n.mine.indexOf(s)
    const longest = Math.max(...n.mine.map((m) => m.dur))
    return { x: n.x + 8, y: n.y + 7 + i * (barH + 3), w: (n.w - 16) * (0.25 + (0.75 * s.dur) / longest), h: barH, r: barH / 2, c: colorOf(s) }
  })
  return { boxes, nodes }
}

// Scroll progress where each view holds: the mark, the waterfall, the flame graph, the map. Between them, morphs.
const STEPS = [[0, 0.12], [0.27, 0.4], [0.55, 0.66], [0.81, 1]]
const PANEL_AT = [0.19, 0.475, 0.735]
function phase(p: number) {
  for (let i = 0; i < STEPS.length; i++) {
    if (p <= STEPS[i][1]) return { a: i, b: i, t: 0 }
    if (i < STEPS.length - 1 && p < STEPS[i + 1][0]) return { a: i, b: i + 1, t: (p - STEPS[i][1]) / (STEPS[i + 1][0] - STEPS[i][1]) }
  }
  return { a: 3, b: 3, t: 0 }
}
// How present each view is: 1 while it holds, fading through the morphs on either side.
const weight = (ph: { a: number; b: number; t: number }, i: number) => (ph.a === i && ph.b === i ? 1 : ph.a === i ? 1 - ph.t : ph.b === i ? ph.t : 0)

export function Scene() {
  const stageRef = useRef<HTMLElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const railRef = useRef<HTMLOListElement>(null)
  const [panel, setPanel] = useState(0)

  useEffect(() => {
    const stage = stageRef.current!
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    let W = 0, H = 0
    let R: Region = { x: 0, y: 0, w: 0, h: 0 }
    let layouts: Box[][] = []
    let nodes: Record<string, Node> = {}
    const started = performance.now()
    const drift = Array.from({ length: 46 }, () => ({ x: Math.random(), y: Math.random(), w: 0.02 + Math.random() * 0.08, v: 0.006 + Math.random() * 0.02, a: 0.05 + Math.random() * 0.1 }))
    const pulses = EDGES.map((_, i) => i / EDGES.length)

    const resize = () => {
      const dpr = Math.min(2, devicePixelRatio || 1)
      W = canvas.clientWidth
      H = canvas.clientHeight
      canvas.width = W * dpr
      canvas.height = H * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // Draw inside the viewer's body, with room around the picture.
      const c = canvas.getBoundingClientRect()
      const b = bodyRef.current!.getBoundingClientRect()
      const pad = W < 960 ? 14 : 28
      R = { x: b.left - c.left + pad, y: b.top - c.top + pad, w: b.width - pad * 2, h: b.height - pad * 2 }
      const map = mapLayout(R)
      layouts = [markLayout(R), waterfallLayout(R), flameLayout(R), map.boxes]
      nodes = map.nodes
    }
    const rr = (x: number, y: number, w: number, h: number, r: number) => {
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2))
    }
    const progress = () => {
      const rect = stage.getBoundingClientRect()
      return clamp(-rect.top / (rect.height - innerHeight))
    }

    const frame = (now: number) => {
      const p = progress()
      const ph = phase(p)
      const time = (now - started) / 1000
      ctx.clearRect(0, 0, W, H)

      // Telemetry drifting past, faint.
      if (!reduce) {
        for (const d of drift) {
          d.x += d.v / 60
          if (d.x > 1.1) {
            d.x = -0.1
            d.y = Math.random()
          }
          const x = d.x * W, y = d.y * H
          if (x > R.x - 40 && y > R.y - 40 && y < R.y + R.h + 40) {
            ctx.fillStyle = `rgba(154,141,255,${d.a * 0.6})`
            ctx.fillRect(x, y, d.w * W * 0.3, 1.5)
          }
        }
      }

      const wW = weight(ph, 1), wF = weight(ph, 2), wM = weight(ph, 3)
      ctx.font = '500 10.5px Mono, ui-monospace, monospace'
      ctx.textBaseline = 'middle'

      // Waterfall furniture: the time axis and the span names.
      if (wW > 0.01) {
        const L = layouts[1]
        const label = L[0].label!
        const first = L[0].row!, last = L[N - 1].row! + L[N - 1].rowH!
        ctx.fillStyle = `rgba(108,106,120,${wW})`
        for (let k = 0; k <= 4; k++) {
          const x = R.x + label + ((R.w - label) * k) / 4
          ctx.fillRect(x, first - 6, 1, last - first + 6)
          // Narrow screens label every other line, so the times do not run into each other.
          if (R.w - label < 360 && k % 2) continue
          ctx.fillText(`${(TOTAL * k) / 4}ms`, Math.min(x + 4, R.x + R.w - 34), first - 14)
        }
        spans.forEach((s, i) => {
          const l = L[i]
          const mid = l.row! + l.rowH! / 2
          ctx.fillStyle = css(rgb(COLORS[s.service]), wW)
          ctx.fillRect(R.x + s.depth * 7, mid - 4, 2, 8)
          ctx.fillStyle = s.failed ? css(rgb(ERROR), wW) : `rgba(195,193,204,${wW})`
          ctx.fillText(s.name.length > 22 ? `${s.name.slice(0, 21)}…` : s.name, R.x + s.depth * 7 + 7, mid)
        })
      }

      // Map furniture: the edges, a request travelling along each, the cards and their names.
      if (wM > 0.01) {
        EDGES.forEach(([a, b], i) => {
          const A = nodes[a], B = nodes[b]
          const sx = A.x + A.w, sy = A.cy, ex = B.x, ey = B.cy
          const mx = (sx + ex) / 2
          ctx.strokeStyle = `rgba(80,79,96,${wM})`
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.moveTo(sx, sy)
          ctx.bezierCurveTo(mx, sy, mx, ey, ex, ey)
          ctx.stroke()
          if (!reduce) {
            pulses[i] = (pulses[i] + 0.006) % 1
            const t = pulses[i], u = 1 - t
            const px = u * u * u * sx + 3 * u * u * t * mx + 3 * u * t * t * mx + t * t * t * ex
            const py = u * u * u * sy + 3 * u * u * t * sy + 3 * u * t * t * ey + t * t * t * ey
            ctx.fillStyle = css(rgb(COLORS[b]), wM)
            ctx.beginPath()
            ctx.arc(px, py, 2.4, 0, Math.PI * 2)
            ctx.fill()
          }
        })
        for (const [svc, n] of Object.entries(nodes)) {
          rr(n.x, n.y, n.w, n.h, 8)
          ctx.fillStyle = `rgba(15,15,21,${wM})`
          ctx.fill()
          ctx.strokeStyle = `rgba(46,46,58,${wM})`
          ctx.lineWidth = 1
          ctx.stroke()
          ctx.fillStyle = `rgba(195,193,204,${wM})`
          ctx.textAlign = 'center'
          ctx.fillText(svc, n.cx, n.y + n.h + 12)
          ctx.textAlign = 'left'
        }
      }

      // The spans themselves, each moving to the next view a little after the one before it.
      const A = layouts[ph.a], B = layouts[ph.b]
      const intro = reduce ? 1 : clamp((now - started) / 1400)
      spans.forEach((s, i) => {
        const t = ease(clamp((ph.t - (i / N) * 0.35) / 0.65))
        const a = A[i], b = B[i]
        let x = a.x + (b.x - a.x) * t
        const y = a.y + (b.y - a.y) * t
        const w = a.w + (b.w - a.w) * t
        const h = a.h + (b.h - a.h) * t
        let alpha = 1
        // Arriving: each span flies in from the left, as if just ingested.
        if (intro < 1) {
          const k = ease(clamp((intro - (i / N) * 0.5) / 0.5))
          x -= (1 - k) * (x + w + 40)
          alpha = k
        }
        let c = mix(a.c, b.c, t)
        // On the mark, a slow light passes over the bars.
        if (ph.a === 0 && ph.b === 0 && !reduce) c = mix(c, [255, 255, 255], Math.max(0, Math.sin(time * 1.1 - (y - R.y) / 70)) ** 6 * 0.35)
        rr(x, y, w, h, a.r + (b.r - a.r) * t)
        ctx.fillStyle = css(c, alpha)
        ctx.fill()
        // Names inside the flame graph's wide bars.
        if (wF > 0.6 && w > 90) {
          ctx.save()
          ctx.beginPath()
          ctx.rect(x, y, w - 4, h)
          ctx.clip()
          ctx.fillStyle = `rgba(9,9,13,${wF * 0.85})`
          ctx.fillText(s.name, x + 6, y + h / 2 + 0.5)
          ctx.restore()
        }
      })

      setPanel(p < PANEL_AT[0] ? 0 : p < PANEL_AT[1] ? 1 : p < PANEL_AT[2] ? 2 : 3)
      railRef.current?.style.setProperty('--p', String(p))
    }

    let running = false
    let raf = 0
    const loop = (now: number) => {
      if (!running) return
      frame(now)
      raf = requestAnimationFrame(loop)
    }
    const io = new IntersectionObserver(([e]) => {
      const was = running
      running = e.isIntersecting
      if (running && !was) raf = requestAnimationFrame(loop)
    })
    io.observe(stage)
    resize()
    addEventListener('resize', resize)
    document.fonts?.ready.then(resize)
    return () => {
      running = false
      cancelAnimationFrame(raf)
      io.disconnect()
      removeEventListener('resize', resize)
    }
  }, [])

  // Scrolls to the middle of a view's stretch of the story.
  const go = (i: number) => {
    const stage = stageRef.current!
    const [a, b] = STEPS[i]!
    scrollTo({ top: stage.offsetTop + ((a! + b!) / 2) * (stage.offsetHeight - innerHeight), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  return (
    <section className="stage" ref={stageRef} aria-label="One request, four ways to read it">
      <div className="pin">
        <div className="grid-bg" />
        <div className="wrap story">
          <div className="chapters">
            <div className="eyebrow">One request, four ways to read it</div>
            <ol className="rail" ref={railRef}>
              {CHAPTERS.map((c, i) => (
                <li key={c.label} className={panel === i ? 'on' : undefined}>
                  <button type="button" onClick={() => go(i)} aria-current={panel === i ? 'step' : undefined}>
                    <span className="n">{String(i).padStart(2, '0')}</span>
                    <span className="t">{c.label}</span>
                  </button>
                  <div className="more">
                    <div>
                      <h2>{c.title}</h2>
                      <p>{c.body}</p>
                      <ul>{c.points.map((pt) => <li key={pt}>{pt}</li>)}</ul>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <div className="viewer">
            <div className="viewer-head">
              <span className="dot" />
              <span className="mono id">trace 4bf92f35…a8e4736</span>
              <span className="route">GET /checkout</span>
              <div className="tabs" role="tablist" aria-label="View">
                {CHAPTERS.map((c, i) => (
                  <button key={c.label} type="button" role="tab" aria-selected={panel === i} onClick={() => go(i)}>{c.tab}</button>
                ))}
              </div>
            </div>
            <div className="viewer-body" ref={bodyRef} />
            <div className="viewer-foot">
              <span><b>420</b> ms</span>
              <span><b>25</b> spans</span>
              <span><b>9</b> services</span>
              <span className="bad"><i />1 failed call, retried</span>
            </div>
          </div>
        </div>
        <canvas ref={canvasRef} aria-hidden="true" />
      </div>
    </section>
  )
}

const CHAPTERS = [
  {
    label: 'The mark',
    tab: 'Mark',
    title: 'The mark is a trace.',
    body: "Oriel's logo is drawn in spans: the bars of one request as it moved through your services. Keep scrolling and the same 25 spans become what Oriel shows you.",
    points: ['One checkout, nine services', 'Drawn live, not a screenshot'],
  },
  {
    label: 'Waterfall',
    tab: 'Waterfall',
    title: 'Every request, span by span.',
    body: 'Each span where it started and as long as it ran, nested under the call that made it, with its logs beside it.',
    points: ['Critical path: what the request waited on', 'Time spent per service'],
  },
  {
    label: 'Flame graph',
    tab: 'Flame graph',
    title: 'The shape of the work.',
    body: 'The same spans stacked under their callers. Concurrent calls get their own rows, so parallel work stays visible.',
    points: ['Double-click any span to zoom', 'Find spans by name, service or id'],
  },
  {
    label: 'Service map',
    tab: 'Map',
    title: 'Who calls whom.',
    body: 'Gather the spans by service and the architecture draws itself: databases, caches, queues and outside APIs.',
    points: ['Rates, errors and latency on every edge', 'Built from spans, no configuration'],
  },
]
