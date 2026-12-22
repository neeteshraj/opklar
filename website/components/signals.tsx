'use client'

import Link from 'next/link'
import { useState } from 'react'

export type Signal = { name: string; href: string; /** Archivo's width axis, 62 to 125. */ width: number; shot: React.ReactNode }

/** Every feature by name, set as one block of type. The one under the pointer, or focused, shows its picture. */
export function Signals({ items }: { items: Signal[] }) {
  const [on, setOn] = useState(1)
  return (
    <div className="sig">
      <ul className="sig-wall">
        {items.map((s, i) => (
          <li key={s.name}>
            <Link href={s.href} className={i === on ? 'on' : undefined} style={{ fontStretch: `${s.width}%` }} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)}>
              {s.name}
            </Link>
          </li>
        ))}
      </ul>
      <div className="sig-shot" aria-hidden="true">
        {items.map((s, i) => <div key={s.name} hidden={i !== on}>{s.shot}</div>)}
        <p>The console, drawn with invented figures.</p>
      </div>
    </div>
  )
}
