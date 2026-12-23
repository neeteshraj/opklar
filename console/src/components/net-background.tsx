import { useEffect, useRef } from 'react'

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
function rgba(hex: string, alpha: number) {
  const h = hex.replace('#', '')
  const n = Number.parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

/** Grid size: columns across, rows into the distance. */
const COLS = 46
const ROWS = 34
/** A request travelling the grid: along a row (dir 0) or a column (dir 1), from one crossing to the next. */
type Pulse = { c: number; r: number; dir: 0 | 1; step: 1 | -1; t: number; speed: number; color: string; hops: number }

/**
 * A mesh behind the sign-in page: a grid laid on a slow, rolling surface that runs to the horizon, with requests
 * travelling its lines in the series colours; a crossing flares as one arrives. The surface swells under the
 * pointer. Drawn once and left still for people who ask for less motion; paused while the tab is hidden.
 */
export function NetBackground({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const still = (matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce')
    let width = 0
    let height = 0
    let frame = 0
    let colors = { fg: '#888888', pulse: [] as string[] }
    const pointer = { x: -1e4, y: -1e4, tx: -1e4, ty: -1e4 }
    const flash = new Float32Array(COLS * ROWS)
    const xs = new Float32Array(COLS * ROWS)
    const ys = new Float32Array(COLS * ROWS)
    const depth = new Float32Array(COLS * ROWS)
    let pulses: Pulse[] = []

    const paint = () => {
      colors = { fg: css('--foreground') || '#888888', pulse: ['--s1', '--s2', '--s4', '--s5', '--primary'].map((v) => css(v) || '#888888') }
    }
    const spawn = (t = 0): Pulse => ({
      c: 2 + Math.floor(Math.random() * (COLS - 4)),
      r: 2 + Math.floor(Math.random() * (ROWS - 4)),
      dir: Math.random() < 0.5 ? 0 : 1,
      step: Math.random() < 0.5 ? 1 : -1,
      t,
      speed: 0.02 + Math.random() * 0.03,
      color: colors.pulse[Math.floor(Math.random() * colors.pulse.length)]!,
      hops: 0,
    })
    const build = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      width = canvas.clientWidth
      height = canvas.clientHeight
      canvas.width = width * dpr
      canvas.height = height * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      pulses = Array.from({ length: 26 }, () => spawn(Math.random()))
    }

    // The surface: a plane seen from above at a low angle, rolled by three slow waves.
    const project = (time: number) => {
      const horizon = -height * 0.18
      const focal = height * 0.9
      const camera = 1.4
      for (let r = 0; r < ROWS; r++) {
        const z = 0.9 + (r / (ROWS - 1)) * 7.5
        for (let c = 0; c < COLS; c++) {
          const x = (c / (COLS - 1) - 0.5) * 9
          const wave = 0.16 * Math.sin(x * 0.9 + time * 0.00035) + 0.12 * Math.sin(z * 0.8 - time * 0.00028) + 0.06 * Math.sin((x + z) * 1.9 + time * 0.0006)
          const i = r * COLS + c
          let sx = width / 2 + (x * focal) / z
          let sy = horizon + ((camera - wave) * focal) / z
          // The pointer lifts the surface beneath it, nearer crossings more.
          const dx = sx - pointer.x
          const dy = sy - pointer.y
          const lift = Math.exp(-(dx * dx + dy * dy) / (2 * 140 * 140))
          sy -= lift * 26 * (1.2 - r / ROWS)
          sx += (dx / 140) * lift * 6
          xs[i] = sx
          ys[i] = sy
          depth[i] = 1 - r / (ROWS - 1)
        }
      }
    }

    const draw = (time: number) => {
      ctx.clearRect(0, 0, width, height)
      pointer.x += (pointer.tx - pointer.x) * 0.08
      pointer.y += (pointer.ty - pointer.y) * 0.08
      project(time)
      ctx.lineWidth = 1
      // Rows, then columns; each segment as bright as it is near, a little brighter under the pointer.
      const segment = (i: number, j: number) => {
        const near = (depth[i]! + depth[j]!) / 2
        const mx = (xs[i]! + xs[j]!) / 2 - pointer.x
        const my = (ys[i]! + ys[j]!) / 2 - pointer.y
        const glow = Math.exp(-(mx * mx + my * my) / (2 * 160 * 160))
        // Far lines fade out entirely, so the rows bunching at the horizon never pile into a band.
        const alpha = near ** 1.8 * 0.11 + glow * near * 0.14
        if (alpha < 0.006) return
        ctx.strokeStyle = rgba(colors.fg, alpha)
        ctx.beginPath()
        ctx.moveTo(xs[i]!, ys[i]!)
        ctx.lineTo(xs[j]!, ys[j]!)
        ctx.stroke()
      }
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS - 1; c++) segment(r * COLS + c, r * COLS + c + 1)
      for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS - 1; r++) segment(r * COLS + c, (r + 1) * COLS + c)
      // Crossings: points near the viewer, and any that a request just reached.
      for (let i = 0; i < COLS * ROWS; i++) {
        const near = depth[i]!
        if (near > 0.45) {
          ctx.fillStyle = rgba(colors.fg, near * 0.22)
          ctx.fillRect(xs[i]! - 0.8, ys[i]! - 0.8, 1.6, 1.6)
        }
        if (flash[i]! > 0.02 && near > 0.3) {
          ctx.strokeStyle = rgba(colors.pulse[0]!, flash[i]! * 0.55)
          ctx.beginPath()
          ctx.arc(xs[i]!, ys[i]!, 2 + (1 - flash[i]!) * 12 * (0.4 + near), 0, Math.PI * 2)
          ctx.stroke()
          flash[i] = flash[i]! * 0.93
        }
      }
      // Requests: a bright head with a fading tail along the line they travel.
      for (const [k, p] of pulses.entries()) {
        const a = p.r * COLS + p.c
        const nc = p.dir === 0 ? p.c + p.step : p.c
        const nr = p.dir === 1 ? p.r + p.step : p.r
        if (nc < 0 || nc >= COLS || nr < 0 || nr >= ROWS) {
          pulses[k] = spawn()
          continue
        }
        const b = nr * COLS + nc
        const hx = xs[a]! + (xs[b]! - xs[a]!) * p.t
        const hy = ys[a]! + (ys[b]! - ys[a]!) * p.t
        const near = depth[a]!
        if (near < 0.12) {
          pulses[k] = spawn()
          continue
        }
        const grad = ctx.createLinearGradient(xs[a]!, ys[a]!, hx, hy)
        grad.addColorStop(0, rgba(p.color, 0))
        grad.addColorStop(1, rgba(p.color, 0.35 + near * 0.6))
        ctx.strokeStyle = grad
        ctx.lineWidth = 1 + near * 1.2
        ctx.beginPath()
        ctx.moveTo(xs[a]!, ys[a]!)
        ctx.lineTo(hx, hy)
        ctx.stroke()
        ctx.lineWidth = 1
        ctx.fillStyle = rgba(p.color, 0.5 + near * 0.5)
        ctx.beginPath()
        ctx.arc(hx, hy, 0.8 + near * 1.8, 0, Math.PI * 2)
        ctx.fill()
        if (still) continue
        p.t += p.speed
        if (p.t >= 1) {
          // Arrived: the crossing flares; the request goes on, sometimes turning, or a new one starts.
          flash[b] = 1
          const turn = Math.random() < 0.3
          pulses[k] = p.hops < 14 ? { ...p, c: nc, r: nr, t: 0, hops: p.hops + 1, dir: turn ? ((1 - p.dir) as 0 | 1) : p.dir, step: turn ? (Math.random() < 0.5 ? 1 : -1) : p.step } : spawn()
        }
      }
      if (!still) frame = requestAnimationFrame(draw)
    }

    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect()
      pointer.tx = e.clientX - r.left
      pointer.ty = e.clientY - r.top
    }
    const onLeave = () => {
      pointer.tx = -1e4
      pointer.ty = -1e4
    }
    const onResize = () => {
      build()
      if (still) draw(0)
    }
    const onVisibility = () => {
      cancelAnimationFrame(frame)
      if (!document.hidden && !still) frame = requestAnimationFrame(draw)
    }
    // The theme can change while the page is open.
    const themes = new MutationObserver(paint)
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })

    paint()
    build()
    frame = requestAnimationFrame(draw)
    window.addEventListener('pointermove', onMove)
    document.addEventListener('pointerleave', onLeave)
    window.addEventListener('resize', onResize)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelAnimationFrame(frame)
      themes.disconnect()
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return <canvas ref={ref} aria-hidden className={className} />
}
