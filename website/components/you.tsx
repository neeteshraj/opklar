'use client'

import type { eventWithTime } from '@rrweb/types'
import type { Replayer } from '@rrweb/replay'
import { useEffect, useRef, useState } from 'react'

import { Icon, Lights } from './mac'

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

/**
 * The visitor's own visit, replayed. The page is recorded into this component's memory by the library the product
 * records with; nothing is stored or sent, and it is gone when the page is left.
 */
export function You() {
  const seen = useRef<eventWithTime[]>([])
  const did = useRef<{ at: number; text: string }[]>([])
  const player = useRef<Replayer>(null)
  const screen = useRef<HTMLDivElement>(null)
  const slider = useRef<HTMLInputElement>(null)
  const time = useRef<HTMLTimeElement>(null)
  const [state, setState] = useState<'waiting' | 'playing' | 'paused' | 'done'>('waiting')
  const [marks, setMarks] = useState<{ at: number; text: string }[]>([])
  const [now, setNow] = useState(-1)

  useEffect(() => {
    let stop: (() => void) | undefined
    let left = false
    // It starts by itself when it comes into view, once. For those who want less motion it stands still until asked.
    const o = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return
      o.disconnect()
      void play(matchMedia('(prefers-reduced-motion: reduce)').matches)
    }, { threshold: 0.3 })
    const pressed = (e: MouseEvent) => {
      const text = (e.target as Element).closest('button, a, summary')
      const name = text?.querySelector('b')?.textContent ?? text?.textContent ?? ''
      if (name && !text?.closest('.you')) did.current.push({ at: Date.now(), text: `Pressed “${name.trim()}”` })
    }
    const start = async () => {
      const { record } = await import('@rrweb/record')
      if (left) return
      stop = record({
        emit: (e) => {
          seen.current.push(e)
          // Ten minutes of a busy visit are enough to show what it does.
          if (seen.current.length > 30000) stop?.()
        },
        // Not the replay itself, nor its clock: that would be recorded as a change with every frame.
        blockSelector: '.you .screen, .you .player',
        maskAllInputs: true,
        sampling: { mousemove: 50, scroll: 100 },
      })
      document.addEventListener('click', pressed, true)
      // The window takes the shape of the visitor's own, so that the picture fills it.
      screen.current!.parentElement!.style.setProperty('--shape', String(innerWidth / innerHeight))
      // Whoever comes back to this part of the page finds it in view at once, when there is nothing to show yet.
      wait = window.setTimeout(() => o.observe(screen.current!), 2000)
    }
    let wait = window.setTimeout(start, 400)
    return () => {
      left = true
      clearTimeout(wait)
      o.disconnect()
      document.removeEventListener('click', pressed, true)
      stop?.()
      player.current?.destroy()
      player.current = null
    }
  }, [])

  /** Plays everything recorded up to this moment, or shows where it ended. */
  const play = async (still = false) => {
    const { Replayer: Player } = await import('@rrweb/replay')
    const box = screen.current
    if (!box || seen.current.length < 2) return
    player.current?.destroy()
    const events = [...seen.current]
    const first = events[0]!.timestamp
    // The visit goes on until this moment; where nothing has happened since, two seconds of it are enough.
    events.push({ type: 5, data: { tag: 'now', payload: null }, timestamp: Math.min(Date.now(), events.at(-1)!.timestamp + 2000) })
    const size = events.find((e) => e.type === 4)?.data as { width: number; height: number }
    // Shorter pauses than 2.5 seconds must play as they were: the player skips them at a speed it rounds to zero.
    // And the keyboard stays with the visitor, whatever had the focus in the recording.
    const p = new Player(events, { root: box, mouseTail: false, skipInactive: true, inactivePeriodThreshold: 2500, triggerFocus: false, showWarning: false })
    player.current = p
    const fit = () => {
      const k = Math.min(box.clientWidth / size.width, box.clientHeight / size.height)
      p.wrapper.style.transform = `translate(-50%, -50%) scale(${k})`
    }
    fit()
    addEventListener('resize', fit)
    p.on('destroy', () => removeEventListener('resize', fit))
    const total = p.getMetaData().totalTime
    slider.current!.max = String(total)
    setMarks([{ at: 0, text: 'Opened this page' }, ...did.current.map((d) => ({ at: d.at - first, text: d.text })).filter((m) => m.at <= total)])
    p.on('finish', () => setState('done'))
    if (still) p.pause(total)
    else p.play()
    setState(still ? 'done' : 'playing')
  }

  /** Puts the slider, the clock and the line above the window where the player is. */
  const show = () => {
    const bar = slider.current!, total = Number(bar.max), t = Math.min(player.current!.getCurrentTime(), total)
    bar.value = String(t)
    bar.style.setProperty('--at', `${(t / total) * 100}%`)
    const said = `${clock(t)} of ${clock(total)}`
    if (bar.ariaValueText !== said) {
      bar.ariaValueText = said
      time.current!.textContent = said.replace('of', '/')
    }
    setNow(marks.findLastIndex((m) => m.at <= t))
  }
  useEffect(() => {
    if (state === 'waiting') return
    show()
    if (state !== 'playing') return
    let id = 0
    const tick = () => {
      id = requestAnimationFrame(tick)
      show()
    }
    tick()
    return () => cancelAnimationFrame(id)
  }, [state, marks])

  const toggle = () => {
    const p = player.current
    if (!p || state === 'done' || p.getCurrentTime() >= Number(slider.current!.max)) return void play()
    if (state === 'playing') p.pause()
    else p.play(p.getCurrentTime())
    setState(state === 'playing' ? 'paused' : 'playing')
  }
  const seek = (at: number) => {
    if (!player.current) return
    player.current.pause(at)
    setState('paused')
    show()
  }
  /** The arrow keys move a second, not a millisecond. */
  const step = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const by = /^Arrow(Right|Up)$/.test(e.key) ? 1000 : /^Arrow(Left|Down)$/.test(e.key) ? -1000 : 0
    if (!by) return
    e.preventDefault()
    seek(Math.min(Number(e.currentTarget.max), Math.max(0, Number(e.currentTarget.value) + by)))
  }
  const total = Number(slider.current?.max ?? 1)

  return (
    <div className="win you">
      <div className="bar"><Lights /><b>Your visit</b><span>{now >= 0 ? marks[now]?.text : 'Recorded in this tab'}</span></div>
      <div className="screen" ref={screen} inert />
      <div className="player">
        <button type="button" onClick={toggle} aria-label={state === 'playing' ? 'Pause' : 'Play your visit'}><Icon name={state === 'playing' ? 'pause-fill' : 'play-fill'} /></button>
        <div className="track">
          {marks.slice(1).map((m) => <i key={m.at} style={{ left: `${(m.at / total) * 100}%` }} />)}
          <input ref={slider} type="range" min={0} max={1} step={1} defaultValue={0} aria-label="Moment in the visit" onChange={(e) => seek(Number(e.target.value))} onKeyDown={step} />
        </div>
        <time ref={time}>0:00</time>
      </div>
    </div>
  )
}
