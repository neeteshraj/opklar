'use client'

import type { eventWithTime } from '@rrweb/types'
import type { Replayer } from '@rrweb/replay'
import { memo, useEffect, useRef, useState } from 'react'

import { Icon, Lights } from './mac'
import { useVisit } from './visit'

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
const less = () => matchMedia('(prefers-reduced-motion: reduce)').matches
/** Brings a part of the window into view, if it is not. */
const bring = (e: Element | null) => e?.scrollIntoView({ block: 'nearest', behavior: less() ? 'instant' : 'smooth' })

/** The strip: a bar for each slice of the visit, as high as the pointer and the page were moved in it. A press is a jump. */
function strip(events: eventWithTime[], total: number, count: number) {
  const slices = Array<number>(count).fill(0), scrolled = new Map<number, number>()
  const add = (time: number, much: number) => { slices[Math.max(0, Math.min(count - 1, Math.floor(((time - events[0]!.timestamp) / total) * count)))]! += much }
  let x = NaN, y = NaN
  for (const e of events) {
    if (e.type !== 3) continue
    const d = e.data
    if (d.source === 1 || d.source === 6) {
      for (const p of d.positions) {
        add(e.timestamp + p.timeOffset, Math.hypot(p.x - x, p.y - y) || 0)
        x = p.x
        y = p.y
      }
    } else if (d.source === 3) {
      add(e.timestamp, Math.abs(d.y - (scrolled.get(d.id) ?? 0)))
      scrolled.set(d.id, d.y)
    } else if (d.source === 5 || (d.source === 2 && d.type === 2)) add(e.timestamp, 300)
  }
  const most = Math.max(1, ...slices)
  return slices.map((s, i) => {
    const half = 0.5 + 13 * Math.sqrt(s / most)
    return `M${i + 0.5} ${15 - half}v${2 * half}`
  }).join('')
}

/** A field to type in. React touches a field with every change around it, which would be recorded, so it stands apart. */
const Masked = memo(function Masked() {
  const [length, setLength] = useState(0)
  return (
    <div>
      <h3>What people type is masked</h3>
      <p>In the browser, before anything is sent.</p>
      <input type="text" aria-label="Type anything here" placeholder="Type anything here" autoComplete="off" spellCheck={false} onChange={(e) => setLength(e.target.value.length)} />
      <p>{length ? <>The recording has <b>{'•'.repeat(length)}</b></> : 'Nothing typed yet.'}</p>
    </div>
  )
})

/** The visitor's own visit, replayed, and three things to try on it. */
export function You() {
  const { events, steps, requests } = useVisit()
  const player = useRef<Replayer>(null)
  const given = useRef(0)
  const stage = useRef<HTMLDivElement>(null)
  const side = useRef<HTMLDivElement>(null)
  const rows = useRef<HTMLOListElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const slider = useRef<HTMLInputElement>(null)
  const time = useRef<HTMLElement>(null)
  const [state, setState] = useState<'waiting' | 'playing' | 'paused'>('waiting')
  const [film, setFilm] = useState(() => ({ total: 0, count: 120, bars: strip([], 1, 120) }))
  const [now, setNow] = useState(-1)
  const [view, setView] = useState<'steps' | 'network'>('steps')
  const [speed, setSpeed] = useState(1)
  const recording = steps.length > 0
  const rage = steps.filter((s) => s.bad)

  /** Makes the player, once. It shows how the visit began. */
  const open = async () => {
    const { Replayer: Player } = await import('@rrweb/replay')
    const box = stage.current
    if (player.current || !box) return
    const p = new Player([...events.current], {
      root: box,
      mouseTail: { strokeStyle: 'rgb(12 14 18 / .4)', lineWidth: 3, duration: 700 },
      // Shorter pauses than 5 seconds must play as they were: the player skips them at a speed it rounds to zero, or to
      // less than the one that was chosen.
      skipInactive: true,
      inactivePeriodThreshold: 5000,
      // And the keyboard stays with the visitor, whatever had the focus in the recording.
      triggerFocus: false,
      showWarning: false,
      // What fades in on this page would stay away from a picture that was stopped as it began to.
      pauseAnimation: false,
      // The picture runs no scripts, which is when this section and the copy buttons are left out.
      insertStyleRules: ['.visit { display: block !important; }', '.copy { display: inline-flex !important; }'],
    })
    const sized = new ResizeObserver(fit)
    p.on('destroy', () => sized.disconnect())
    sized.observe(box)
    player.current = p
    given.current = events.current.length
    fill()
    p.pause(0)
    setState('paused')
  }

  /** Gives the stage the shape of the browser window. If that changed it is the largest: the bar of a phone's browser comes and goes. */
  const fit = () => {
    const sizes = events.current.flatMap((e) => (e.type === 4 ? e.data : e.type === 3 && e.data.source === 4 ? e.data : []))
    const box = stage.current!, width = Math.max(...sizes.map((s) => s.width)), height = Math.max(...sizes.map((s) => s.height))
    box.closest<HTMLElement>('.visit')!.style.setProperty('--shape', String(width / height))
    box.style.setProperty('--fit', String(box.getBoundingClientRect().width / width))
  }

  /** Gives the player what was recorded since it was last filled. */
  const fill = () => {
    const p = player.current!, all = events.current
    for (const e of all.slice(given.current)) p.addEvent(e)
    given.current = all.length
    fit()
    // The visit goes on until this moment; where nothing has happened since, two seconds of it are enough.
    p.addEvent({ type: 5, data: { tag: 'now', payload: null }, timestamp: Math.min(Date.now(), all.at(-1)!.timestamp + 2000) })
    const total = p.getMetaData().totalTime, count = Math.max(40, Math.min(140, Math.round(track.current!.clientWidth / 7)))
    setFilm({ total, count, bars: strip(all, total, count) })
  }

  /** Whether more was done since than moving the pointer. */
  const more = () => steps.some((s) => s.at > player.current!.getMetaData().totalTime) || events.current.slice(given.current).some((e) => e.type === 3 && (e.data.source === 5 || (e.data.source === 2 && e.data.type === 2)))

  /** Plays from a moment on, or from where it stands: at the end that is what was done since, or else the beginning. */
  const play = async (from?: number) => {
    await open()
    const p = player.current
    if (!p) return
    const ended = p.getCurrentTime() >= p.getMetaData().totalTime, news = more()
    if (news) fill()
    let at = from ?? (ended && !news ? 0 : p.getCurrentTime())
    // The player skips the pauses it runs into, but not one it begins in.
    const start = events.current[0]!.timestamp
    const next = events.current.slice(0, given.current).find((e) => e.type === 3 && e.data.source > 0 && e.data.source < 7 && e.timestamp - start > at)
    if (next && next.timestamp - start - at > 3000) at = next.timestamp - start - 1000
    // It may have been chosen before there was a player.
    p.setConfig({ speed })
    p.play(Math.max(0, at))
    setState('playing')
  }
  const toggle = () => {
    if (state !== 'playing') return void play()
    player.current!.pause()
    setState('paused')
  }

  /** Puts the strip, the clock and the list where the player is. */
  const show = () => {
    const p = player.current!, total = p.getMetaData().totalTime, at = Math.min(p.getCurrentTime(), total), bar = slider.current!
    track.current!.style.setProperty('--at', String(at / total))
    bar.value = String(at)
    const said = `${clock(at)} of ${clock(total)}`
    if (bar.ariaValueText !== said) {
      bar.ariaValueText = said
      time.current!.textContent = clock(at)
    }
    // A step lights up just before it happens, so that a press is seen.
    setNow(steps.findLastIndex((s) => s.at <= at + 300))
    return at < total
  }
  const seek = (to: number) => {
    const p = player.current
    if (!p) return
    p.pause(Math.max(0, Math.min(film.total, to)))
    show()
  }
  /** Pressing or pulling anywhere on the strip. While it is held the player waits. */
  const pull = (e: React.PointerEvent<HTMLDivElement>) => {
    const bar = e.currentTarget
    if (e.type === 'pointerdown' && e.button === 0) bar.setPointerCapture(e.pointerId)
    if (!bar.hasPointerCapture(e.pointerId)) return
    const { left, width } = bar.getBoundingClientRect()
    seek(((e.clientX - left) / width) * film.total)
  }
  const goOn = () => {
    if (state === 'playing') player.current!.play(player.current!.getCurrentTime())
  }
  /** The arrow keys move a second, not a millisecond. */
  const step = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const by = /^Arrow(Right|Up)$/.test(e.key) ? 1000 : /^Arrow(Left|Down)$/.test(e.key) ? -1000 : 0
    if (!by) return
    e.preventDefault()
    seek(Number(e.currentTarget.value) + by)
    goOn()
  }

  // The player is made when the window comes near, and starts by itself, once, when it has been in view for a moment.
  // For those who want less motion it stands still until asked.
  useEffect(() => {
    if (!recording) return
    let wait = 0
    const near = new IntersectionObserver(([e]) => {
      if (e!.isIntersecting) void open()
    }, { rootMargin: '100% 0px' })
    const here = new IntersectionObserver(([e]) => {
      clearTimeout(wait)
      if (e!.intersectionRatio < 0.5) return
      wait = window.setTimeout(() => {
        here.disconnect()
        begin.current()
        // Whoever comes back to this part of the page finds it in view at once, when there is nothing to show yet.
      }, Math.max(1000, 3000 - (Date.now() - events.current[0]!.timestamp)))
    }, { threshold: 0.5 })
    near.observe(stage.current!)
    if (!less()) here.observe(stage.current!)
    return () => {
      clearTimeout(wait)
      near.disconnect()
      here.disconnect()
      player.current?.destroy()
      player.current = null
    }
  }, [recording])
  const begin = useRef(() => {})
  begin.current = () => {
    if (state === 'playing' || player.current?.getCurrentTime()) return
    if (player.current) fill()
    void play(0)
  }

  useEffect(() => {
    if (state === 'waiting') return
    show()
    if (state === 'paused') {
      // What is done meanwhile joins the strip once the hand rests.
      const rest = setInterval(() => { if (more() && Date.now() - events.current.at(-1)!.timestamp > 700) fill() }, 500)
      return () => clearInterval(rest)
    }
    let frame = requestAnimationFrame(function tick() {
      if (show()) frame = requestAnimationFrame(tick)
      else {
        player.current!.pause()
        setState('paused')
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [state, steps, film])

  // Only the list moves, never the page. On a phone the lower end of the list can be out of sight.
  useEffect(() => {
    const box = rows.current, row = box?.children[now] as HTMLElement | undefined
    if (!box || !row) return
    const list = box.getBoundingClientRect(), { top, bottom } = row.getBoundingClientRect()
    if (top < list.top || bottom > Math.min(list.bottom, innerHeight)) box.scrollTop = row.offsetTop
  }, [now, view])

  const slowest = Math.max(1, ...requests.map((r) => r.responseEnd - r.startTime))
  return (
    <>
      <div className="rise">
        <div className="win you">
          <div className="bar"><Lights /><b>Your visit</b><span><i className={`lamp ${rage.length ? 'red' : ''}`} />{rage.length ? `${rage.length} rage click${rage.length > 1 ? 's' : ''}` : 'Nothing went wrong'}</span></div>
          <div className="stage" ref={stage} inert />
          <div className="player">
            <button type="button" onClick={toggle} aria-label={state === 'playing' ? 'Pause' : 'Play your visit'}><Icon name={state === 'playing' ? 'pause-fill' : 'play-fill'} /></button>
            <time><b ref={time} style={{ minWidth: `${clock(film.total).length}ch` }}>0:00</b> / {clock(film.total)}</time>
            <div className="track" ref={track} onPointerDown={pull} onPointerMove={pull} onLostPointerCapture={goOn}>
              {['', 'past'].map((c) => <svg key={c} className={c} viewBox={`0 0 ${film.count} 30`} preserveAspectRatio="none" aria-hidden="true"><path d={film.bars} /></svg>)}
              {steps.map((s, i) => s.at <= film.total && <i key={s.at + s.text} className={s.bad ? 'bad' : i <= now ? 'past' : undefined} style={{ left: `${(s.at / film.total) * 100}%` }} />)}
              <input ref={slider} type="range" min={0} max={film.total} step={1} defaultValue={0} aria-label="Moment in the visit" onChange={(e) => { seek(Number(e.target.value)); goOn() }} onKeyDown={step} />
            </div>
            <div className="seg" role="group" aria-label="Speed">
              {[1, 2, 4].map((n) => <button key={n} type="button" aria-pressed={n === speed} onClick={() => { setSpeed(n); player.current?.setConfig({ speed: n }) }}>{n}×</button>)}
            </div>
          </div>
          <div className="side" ref={side}>
            <div className="seg" role="group" aria-label="What to list">
              <button type="button" aria-pressed={view === 'steps'} onClick={() => setView('steps')}>Steps <small>{steps.length}</small></button>
              <button type="button" aria-pressed={view === 'network'} onClick={() => setView('network')}>Network <small>{requests.length}</small></button>
            </div>
            {view === 'steps' ? (
              <ol ref={rows}>
                {steps.map((s, i) => (
                  <li key={s.at + s.text}>
                    <button type="button" className={s.bad ? 'bad' : undefined} aria-current={i === now ? 'step' : undefined} onClick={() => play(s.at - 300)}>
                      <Icon name={s.icon} /><span>{s.text}</span><time>{clock(s.at)}</time>
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <ul tabIndex={0} aria-label="Requests this page has made">
                {requests.slice(0, 60).map((r, i) => {
                  const { pathname } = new URL(r.name), ms = r.responseEnd - r.startTime
                  return <li key={i}><span>{pathname}</span><time>{Math.round(ms)} ms</time><i style={{ width: `${(ms / slowest) * 100}%` }} /></li>
                })}
                {requests.length > 60 && <li>The first 60 of {requests.length}.</li>}
              </ul>
            )}
          </div>
        </div>
      </div>
      <div className="tries rise">
        <Masked />
        <div>
          <h3>Rage clicks are found for you</h3>
          <p>Three quick presses on something that does nothing.</p>
          <button type="button" className="btn small">Press me, impatiently</button>
          <p aria-live="polite">{rage.length ? <>Found at {clock(rage.at(-1)!.at)}. <button type="button" onClick={() => { setView('steps'); bring(stage.current); void play(rage.at(-1)!.at - 1000) }}>Watch it</button></> : 'None found yet.'}</p>
        </div>
        <div>
          <h3>Every request opens its trace</h3>
          <p>This page has made {requests.length} requests so far.</p>
          <button type="button" className="btn small" onClick={() => { setView('network'); bring(side.current) }}>Show them</button>
          <p>The slowest took {Math.round(slowest)} ms.</p>
        </div>
      </div>
    </>
  )
}
