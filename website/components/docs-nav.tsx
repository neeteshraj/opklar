'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'

/** The documentation's contents, grouped, with the page being read marked. On a phone, folded behind a button. */
export function DocsNav({ groups }: { groups: { name: string; pages: { href: string; title: string }[] }[] }) {
  const path = usePathname()
  const [open, setOpen] = useState(false)
  // Opening a page closes the contents again.
  useEffect(() => setOpen(false), [path])
  const current = groups.flatMap((g) => g.pages).find((p) => p.href === path)
  return (
    <>
      <button type="button" className="docs-toggle" aria-expanded={open} aria-controls="docs-contents" onClick={() => setOpen(!open)}>
        <span>Contents</span>
        <span className="docs-here">{current?.title}</span>
      </button>
      <nav id="docs-contents" className={`docs-nav${open ? ' open' : ''}`} aria-label="Documentation">
        {groups.map((g) => (
          <div key={g.name}>
            <span className="docs-group">{g.name}</span>
            <ul>
              {g.pages.map((p) => (
                <li key={p.href}>
                  <Link href={p.href} aria-current={path === p.href ? 'page' : undefined}>
                    {p.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </>
  )
}
