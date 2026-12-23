'use client'

import { useEffect, useState } from 'react'

import { Icon, Lights } from './mac'

// Invented lines, made in the browser.
const LINES: [string, string, string][] = [
  ['info', 'search', 'found 14 trains from=Oslo S to=Bergen'],
  ['info', 'gateway', 'GET /stations/osl 200 in 41 ms'],
  ['debug', 'checkout', 'cart 5f1e kept for 5 minutes'],
  ['warn', 'images', 'resized platform-4.jpg in 912 ms, slower than usual'],
  ['info', 'payment', 'charged amount=1198.00 currency=NOK'],
  ['info', 'mail', 'receipt sent for order 9921'],
  ['error', 'images', 'stopped for using more than 512 MB'],
  ['info', 'web', 'GET /timetable 200 in 58 ms'],
  ['info', 'auth', 'session renewed user=u_7c2 with=passkey'],
  ['warn', 'timetable-db', 'connection pool is full, 3 waiting'],
  ['info', 'assistant', 'answered in 1.2 s with 11,400 tokens'],
]
type Line = { key: number; time: string; level: string; service: string; text: string }
// What stands there until the script runs, or if it never does.
const FIRST: Line[] = LINES.map(([level, service, text], i) => ({ key: -1 - i, time: `14:28:${10 + i * 2}`, level, service, text }))
let seq = 0
let at = 0
/** Any line but the last one again. */
const line = (ago = 0): Line => {
  at = (at + 1 + Math.floor(Math.random() * (LINES.length - 1))) % LINES.length
  const [level, service, text] = LINES[at]!
  return { key: seq++, time: new Date(Date.now() - ago).toTimeString().slice(0, 8), level, service, text }
}

/** Log lines as they come in, about one a second, until they are paused. With reduced motion they stand still until asked. */
export function Tail() {
  const [lines, setLines] = useState(FIRST)
  const [on, setOn] = useState(false)
  useEffect(() => {
    setLines(Array.from({ length: 11 }, (_, i) => line((10 - i) * 900)))
    setOn(!matchMedia('(prefers-reduced-motion: reduce)').matches)
  }, [])
  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => { if (!document.hidden) setLines((l) => [...l.slice(-10), line()]) }, 900)
    return () => clearInterval(timer)
  }, [on])
  return (
    <div className="win tail">
      <div className="bar"><Lights /><b>Logs</b><button type="button" className="copy" onClick={() => setOn(!on)}><Icon name={on ? 'pause-fill' : 'play-fill'} />{on ? 'Pause' : 'Play'}</button></div>
      <div className="lines" role="img" aria-label="An example: log lines as they come in">
        {lines.map((l) => <p key={l.key}><time>{l.time}</time><span className={`level ${l.level}`}>{l.level}</span><b>{l.service}</b><span>{l.text}</span></p>)}
      </div>
    </div>
  )
}
