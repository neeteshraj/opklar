import { useEffect, useRef } from 'react'

type Node = { x: number; y: number; z: number; phase: number; flash: number; links: number[] }
type Pulse = { from: number; to: number; t: number; speed: number; color: string; hops: number }

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
function rgba(hex: string, alpha: number) {
  const h = hex.replace('#', '')
  const n = Number.parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

/**
 * A net of points and links behind the sign-in page, with requests travelling it: pulses hop from point to
 * point along the links and a point flares as one arrives. The net leans with the pointer for depth. Drawn
 * once and left still for people who ask for less motion; paused while the tab is hidden.
 */
export function NetBackground({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    let width = 0
    let height = 0
    let nodes: Node[] = []
    let pulses: Pulse[] = []
    let colors = { line: '', node: '', pulse: [] as string[] }
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
    let frame = 0

    const paint = () => {
      const fg = css('--foreground') || '#888888'
      colors = { line: rgba(fg, 0.075), node: rgba(fg, 0.24), pulse: ['--s1', '--s2', '--s4', '--s5'].map((v) => css(v) || '#7262ff') }
    }

    const build = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      width = canvas.clientWidth
      height = canvas.clientHeight
      canvas.width = width * dpr
      canvas.height = height * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // A loose triangular lattice: even enough to read as a net, jittered so it never looks like graph paper.
      const gap = Math.max(90, Math.min(130, width / 13))
      nodes = []
      let row = 0
      for (let y = -gap; y < height + gap; y += gap * 0.87, row++) {
        for (let x = -gap; x < width + gap; x += gap) {
          nodes.push({ x: x + (row % 2 ? gap / 2 : 0) + (Math.random() - 0.5) * gap * 0.55, y: y + (Math.random() - 0.5) * gap * 0.45, z: 0.35 + Math.random() * 0.65, phase: Math.random() * Math.PI * 2, flash: 0, links: [] })
        }
      }
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i]!
          const b = nodes[j]!
          if (Math.hypot(a.x - b.x, a.y - b.y) < gap * 1.3 && Math.random() < 0.78) {
            a.links.push(j)
            b.links.push(i)
          }
        }
      }
      pulses = []
      const count = Math.round(nodes.length * 0.1)
      for (let i = 0; i < count; i++) pulses.push(spawn(Math.random()))
    }

    const spawn = (t = 0): Pulse => {
      let from = Math.floor(Math.random() * nodes.length)
      for (let tries = 0; nodes[from]!.links.length === 0 && tries < 20; tries++) from = Math.floor(Math.random() * nodes.length)
      const links = nodes[from]!.links
      return { from, to: links[Math.floor(Math.random() * links.length)] ?? from, t, speed: 0.004 + Math.random() * 0.008, color: colors.pulse[Math.floor(Math.random() * colors.pulse.length)]!, hops: 0 }
    }

    // Where a point is drawn: its place, a slow drift, and a lean towards the pointer, more for nearer points.
    const at = (n: Node, time: number) => ({
      x: n.x + Math.sin(time * 0.00025 + n.phase) * 5 * n.z + pointer.x * 26 * n.z,
      y: n.y + Math.cos(time * 0.0002 + n.phase) * 4 * n.z + pointer.y * 18 * n.z,
    })

    const draw = (time: number) => {
      ctx.clearRect(0, 0, width, height)
      pointer.x += (pointer.tx - pointer.x) * 0.04
      pointer.y += (pointer.ty - pointer.y) * 0.04
      const pos = nodes.map((n) => at(n, time))
      ctx.lineWidth = 1
      ctx.strokeStyle = colors.line
      ctx.beginPath()
      nodes.forEach((n, i) => {
        for (const j of n.links) {
          if (j < i) continue
          ctx.moveTo(pos[i]!.x, pos[i]!.y)
          ctx.lineTo(pos[j]!.x, pos[j]!.y)
        }
      })
      ctx.stroke()
      nodes.forEach((n, i) => {
        const p = pos[i]!
        ctx.fillStyle = colors.node
        ctx.beginPath()
        ctx.arc(p.x, p.y, 0.9 + n.z * 1.4, 0, Math.PI * 2)
        ctx.fill()
        if (n.flash > 0.02) {
          ctx.strokeStyle = rgba(colors.pulse[0]!, n.flash * 0.6)
          ctx.beginPath()
          ctx.arc(p.x, p.y, 3 + (1 - n.flash) * 10, 0, Math.PI * 2)
          ctx.stroke()
          n.flash *= 0.94
        }
      })
      for (const [k, p] of pulses.entries()) {
        const a = pos[p.from]!
        const b = pos[p.to]!
        const head = { x: a.x + (b.x - a.x) * p.t, y: a.y + (b.y - a.y) * p.t }
        const tail = Math.max(0, p.t - 0.35)
        const grad = ctx.createLinearGradient(a.x + (b.x - a.x) * tail, a.y + (b.y - a.y) * tail, head.x, head.y)
        grad.addColorStop(0, rgba(p.color, 0))
        grad.addColorStop(1, rgba(p.color, 0.9))
        ctx.strokeStyle = grad
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.moveTo(a.x + (b.x - a.x) * tail, a.y + (b.y - a.y) * tail)
        ctx.lineTo(head.x, head.y)
        ctx.stroke()
        ctx.fillStyle = p.color
        ctx.beginPath()
        ctx.arc(head.x, head.y, 1.9, 0, Math.PI * 2)
        ctx.fill()
        if (still) continue
        p.t += p.speed
        if (p.t >= 1) {
          // Arrived: the point flares, and the request goes on to a neighbour, or a new one starts elsewhere.
          nodes[p.to]!.flash = 1
          const next = nodes[p.to]!.links.filter((j) => j !== p.from)
          pulses[k] = p.hops < 5 && next.length ? { ...p, from: p.to, to: next[Math.floor(Math.random() * next.length)]!, t: 0, hops: p.hops + 1 } : spawn()
        }
      }
      if (!still) frame = requestAnimationFrame(draw)
    }

    const onMove = (e: PointerEvent) => {
      pointer.tx = e.clientX / window.innerWidth - 0.5
      pointer.ty = e.clientY / window.innerHeight - 0.5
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
    window.addEventListener('resize', onResize)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelAnimationFrame(frame)
      themes.disconnect()
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return <canvas ref={ref} aria-hidden className={className} />
}
