'use client'

import Link from 'next/link'
import { useEffect, useRef } from 'react'
import { GITHUB } from './links'

// One checkout request, the invented example the page opens with: [service, name, depth, start ms, duration ms].
const SPANS: [string, string, number, number, number][] = [
  ['web', 'GET /checkout', 0, 0, 420],
  ['gateway', 'POST /api/orders', 1, 8, 398],
  ['checkout', 'PlaceOrder', 2, 14, 386],
  ['checkout', 'auth.verify', 3, 18, 22],
  ['redis', 'GET session', 4, 21, 4],
  ['postgres', 'SELECT price', 3, 30, 12],
  ['inventory', 'Reserve', 3, 44, 96],
  ['postgres', 'SELECT stock', 4, 50, 18],
  ['postgres', 'UPDATE stock', 4, 72, 26],
  ['kafka', 'produce inventory.reserved', 4, 110, 10],
  ['payments', 'Charge', 3, 146, 192],
  ['payments', 'risk.score', 4, 150, 38],
  ['payments', 'POST /authorize', 4, 194, 40],
  ['payments', 'POST /authorize (retry)', 4, 240, 78],
  ['postgres', 'INSERT payments', 4, 322, 13],
  ['checkout', 'order.create', 3, 342, 40],
  ['postgres', 'INSERT orders', 4, 345, 19],
  ['kafka', 'produce order.placed', 3, 388, 7],
  ['notify', 'email.render', 4, 399, 11],
]
const TOTAL = 420
const BROKE = 12
const pct = (ms: number) => `${(ms / TOTAL) * 100}%`

const STEPS = [
  { kind: 'Deployment', at: '14:02', text: 'payments 2.14.1 goes live', left: 0 },
  { kind: 'Trace', at: '14:09', text: 'POST /authorize stops at 40 ms, then retries', left: 9 },
  { kind: 'Log', at: '14:09', text: 'authorize timed out after 40ms, retrying', left: 18, mono: true },
  { kind: 'Replay', at: '14:10', text: 'The customer presses Pay a second time', left: 27 },
  { kind: 'Incident', at: '14:12', text: 'On-call is paged, with the deploy on the timeline', left: 36 },
]

/** The hero is a trace with one failed span. Scrolling grows that span until it fills the screen, and what caused it is
 *  inside. The growing is a CSS scroll animation; this only measures where the span sits. */
export function Opening() {
  const pin = useRef<HTMLDivElement>(null)
  const span = useRef<HTMLElement>(null)
  useEffect(() => {
    const measure = () => {
      if (!pin.current || !span.current) return
      const p = pin.current.getBoundingClientRect()
      const row = span.current.parentElement!.getBoundingClientRect()
      // From the row and the span's own offsets: its drawn size is still growing while the trace plays.
      const left = row.left - p.left + span.current.offsetLeft
      const top = row.top - p.top + span.current.offsetTop
      const set = (k: string, v: number) => pin.current!.style.setProperty(k, `${v}px`)
      set('--t', top)
      set('--l', left)
      set('--r', p.width - left - span.current.offsetWidth)
      set('--b', p.height - top - span.current.offsetHeight)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(pin.current!)
    document.fonts.ready.then(measure)
    return () => ro.disconnect()
  }, [])
  return (
    <section className="opening">
      <div className="op-pin" ref={pin}>
        <div className="op-hero">
          <div className="wrap">
            <h1>Find what <span className="broke">broke.</span></h1>
            <div className="op-row">
              <p>Oriel is open-source observability you run on your own servers: traces, logs, metrics and errors, joined up.</p>
              <div className="ctas">
                <Link className="btn primary" href="/self-host">Self-host</Link>
                <a className="btn" href={GITHUB} rel="noopener">Read the source</a>
              </div>
            </div>
          </div>
          <div className="wf" role="img" aria-label="An example trace of one checkout request. Every span succeeded except one call to POST /authorize, shown in red.">
            {SPANS.map(([service, name, depth, start, dur], i) => (
              <div key={name} className={`wf-row${i === BROKE ? ' bad' : ''}${start + dur > 330 ? ' in' : ''}`} data-depth={depth}>
                <i ref={i === BROKE ? span : undefined} style={{ left: pct(start), width: pct(dur), animationDelay: `${start * 2.2}ms`, animationDuration: `${Math.max(120, dur * 2.2)}ms` }} />
                <span style={start + dur > 330 ? { right: `calc(${pct(TOTAL - start)} + 8px)` } : { left: `calc(${pct(start + dur)} + 8px)` }}>
                  <b>{service}</b> {name}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="op-in">
          <div className="wrap">
            <h2>One call timed out. Here is why.</h2>
            <ol>
              {STEPS.map((s) => (
                <li key={s.kind} style={{ '--x': `${s.left}%` } as React.CSSProperties}>
                  <span className="what">{s.kind}<time>{s.at}</time></span>
                  <span className={`bar${s.mono ? ' mono' : ''}`}>{s.text}</span>
                </li>
              ))}
            </ol>
            <p>An invented incident. In the console, each of these is a click from the next.</p>
          </div>
        </div>
      </div>
    </section>
  )
}
