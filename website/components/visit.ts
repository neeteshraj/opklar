import type { eventWithTime } from '@rrweb/types'
import { useEffect, useRef, useState } from 'react'

/** Something the visitor did. Presses on the same thing, each within a second of the one before, share a `run`. */
export type Step = { at: number; icon: string; text: string; run?: number; bad?: boolean }

const lasting = (ms: number) => (ms <= 1000 ? 'a second' : `${Math.ceil(ms / 1000)} seconds`)

/** What a person would call a button or a link. */
const nameOf = (e: Element) => (e.getAttribute('aria-label') ?? (e.querySelector('.name') ?? e.querySelector('b') ?? e).textContent).trim()

/**
 * Records this visit into memory with the library the product records with, and beside it, in plain words, what was done
 * and which requests were made. Nothing is stored or sent, and it is gone when the page is left.
 */
export function useVisit() {
  const events = useRef<eventWithTime[]>([])
  const [steps, setSteps] = useState<Step[]>([])
  const [requests, setRequests] = useState<PerformanceResourceTiming[]>([])

  useEffect(() => {
    const over = new AbortController(), { signal } = over
    const now = () => Date.now() - events.current[0]!.timestamp
    // A rage click takes the place of the single presses it is made of.
    const add = (step: Step) => {
      if (!signal.aborted) setSteps((all) => [...all.filter((s) => !step.bad || s.run !== step.run), step].sort((a, b) => a.at - b.at))
    }

    let run: { on?: Element; at: number[]; bad?: boolean } = { at: [] }
    const pressed = (e: MouseEvent) => {
      const on = (e.target as Element).closest('button, a, summary')
      if (!on || on.closest('.you')) return
      const at = now()
      if (on !== run.on || at - run.at.at(-1)! > 1000) run = { on, at: [] }
      run.at.push(at)
      const times = run.at.length, first = run.at[0]!, text = `Pressed “${nameOf(on)}”`
      run.bad ||= times > 2 && at - run.at.at(-3)! <= 1000
      add({ icon: 'cursor-click', run: first, ...(run.bad ? { at: first, bad: true, text: `${text} ${times}\u00a0times in ${lasting(at - first)}` } : { at, text }) })
    }

    // That something was typed, and into which field. Never what.
    let field: EventTarget | null = null
    const typed = (e: Event) => {
      const into = e.target as HTMLInputElement
      if (into === field || into.closest('.you')) return
      field = into
      add({ at: now(), icon: 'cursor-text', text: `Typed in “${into.labels?.[0]?.textContent ?? into.ariaLabel ?? 'a field'}”` })
    }

    let left = 0
    const away = () => {
      if (document.hidden) left = now()
      else if (left) add({ at: left, icon: 'browsers', text: `Left this tab for ${lasting(now() - left)}` })
    }

    // A heading that comes into view and stays for a second was scrolled to. One that is there from the start was not.
    const arriving = new Map<Element, number>()
    const headings = new IntersectionObserver((all) => {
      for (const { target, intersectionRatio } of all) {
        const at = now(), still = arriving.has(target) && intersectionRatio >= 0.9
        clearTimeout(arriving.get(target))
        arriving.set(target, still ? window.setTimeout(() => add({ at, icon: 'arrow-down', text: `Scrolled to “${target.textContent}”` }), 1000) : 0)
      }
    }, { rootMargin: '-72px 0px 0px', threshold: 0.9 })

    const network = new PerformanceObserver((list) => {
      const own = (list.getEntries() as PerformanceResourceTiming[]).filter((r) => new URL(r.name).origin === location.origin)
      setRequests((all) => [...all, ...own].sort((a, b) => a.startTime - b.startTime))
    })

    const start = async () => {
      const { record } = await import('@rrweb/record')
      if (signal.aborted) return
      const stop = record({
        emit: (e) => {
          // Over the window below the pointer goes on, though what it is over there has no name in the recording.
          if (e.type === 3 && e.data.source === 1) for (const p of e.data.positions) if (p.id < 0) p.id = record.mirror.getId(document.body)
          // A press with a key has no place on the page. It is shown on what was pressed.
          if (e.type === 3 && e.data.source === 2 && e.data.type === 2 && !e.data.x && !e.data.y) {
            const box = (record.mirror.getNode(e.data.id) as Element | null)?.getBoundingClientRect()
            if (box) Object.assign(e.data, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
          }
          events.current.push(e)
          // Ten minutes of a busy visit are enough to show what it does.
          if (events.current.length > 30000) over.abort()
        },
        // Not the replay itself, nor what moves with it: that would be recorded as a change with every frame. Nor what the
        // page asks for ahead of time: the picture does not need it, and the browser warns when it is not used.
        blockSelector: '.you .stage, .you .side, .you .player, link[rel="preload"]',
        maskAllInputs: true,
        maskInputFn: (text) => '•'.repeat(text.length),
        sampling: { mousemove: 50, scroll: 100 },
      })
      add({ at: 0, icon: 'globe-simple', text: 'Opened the page' })
      document.addEventListener('click', pressed, { capture: true, signal })
      document.addEventListener('input', typed, { capture: true, signal })
      document.addEventListener('focusout', () => { field = null }, { signal })
      document.addEventListener('visibilitychange', away, { signal })
      for (const h of document.querySelectorAll('main h2:not(.win h2)')) headings.observe(h)
      for (const type of ['navigation', 'resource']) network.observe({ type, buffered: true })
      signal.addEventListener('abort', () => {
        stop?.()
        headings.disconnect()
        network.disconnect()
      })
    }
    const wait = setTimeout(start, 400)
    return () => {
      clearTimeout(wait)
      over.abort()
    }
  }, [])

  return { events, steps, requests }
}
