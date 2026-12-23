'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { Icon } from './mac'
import { closeBehind } from './tabs'

export type SideGroup = { name?: string; items: { href: string; title: string; icon?: string }[] }

/** The contents of a page, beside it, with what is being read marked. On a phone they open from a button. */
export function Side({ label, groups }: { label: string; groups: SideGroup[] }) {
  const path = usePathname()
  const [seen, setSeen] = useState('')
  const list = useRef<HTMLElement>(null)
  const items = groups.flatMap((g) => g.items)
  const here = items.find((i) => i.href === seen || i.href === path)

  // Parts of this page: the last one to begin in the upper quarter of the screen, or above it, is being read. Parts that
  // stand side by side are read one after the other, each for its share of their row; one that was asked for keeps the mark.
  useEffect(() => {
    const parts = groups.flatMap((g) => g.items).filter((i) => i.href.startsWith('#')).flatMap((i) => document.getElementById(i.href.slice(1)) ?? [])
    if (!parts.length) return
    let asked = location.hash.slice(1), found = false
    const mark = () => {
      const at = parts.map((p) => p.getBoundingClientRect()), line = innerHeight / 4 + 1
      const last = at.findLastIndex((r) => r.top <= line)
      if (last < 0) return setSeen('')
      const { top } = at[last]!, first = at.findIndex((r) => Math.abs(r.top - top) < 1), row = at.slice(first, last + 1)
      const read = Math.min(row.length - 1, Math.floor(((line - top) / Math.max(...row.map((r) => r.height))) * row.length))
      const wanted = parts.slice(first, last + 1).findIndex((p) => p.id === asked)
      if (wanted >= 0) found = true
      else if (found) asked = ''
      setSeen(`#${parts[first + Math.max(read, wanted)]!.id}`)
    }
    const ask = () => {
      asked = location.hash.slice(1)
      mark()
    }
    mark()
    addEventListener('scroll', mark, { passive: true })
    addEventListener('hashchange', ask)
    return () => {
      removeEventListener('scroll', mark)
      removeEventListener('hashchange', ask)
    }
  }, [groups])

  // In a list taller than the screen the marked item stays in sight. Only the list moves, never the page.
  const showHere = () => {
    const box = list.current, item = box?.querySelector<HTMLElement>('[aria-current]')
    if (box && item && (item.offsetTop < box.scrollTop || item.offsetTop + item.offsetHeight > box.scrollTop + box.clientHeight)) box.scrollTop = item.offsetTop - box.clientHeight / 2
  }
  useEffect(showHere, [here?.href])

  return (
    <aside className="side-list">
      {/* The list opens under the bar, so the button goes there first. */}
      <button type="button" popoverTarget="contents" onClick={(e) => scrollBy({ top: Math.max(0, e.currentTarget.getBoundingClientRect().top - 64), behavior: 'instant' })}><b>{label}</b><span>{here?.title}</span><Icon name="caret-down-bold" /></button>
      <nav id="contents" popover="auto" aria-label={label} ref={list} onToggle={showHere} onBlur={closeBehind}>
        {groups.map((g, n) => (
          <div key={g.name ?? n}>
            {g.name && <p>{g.name}</p>}
            <ul>
              {g.items.map((i) => {
                // A plain link to a part of the page takes the keyboard there too. Other pages are fetched when asked for:
                // there are two dozen in this list.
                const part = i.href.startsWith('#')
                const To = part ? 'a' : Link
                return (
                  <li key={i.href}>
                    <To href={i.href} {...(!part && { prefetch: false })} aria-current={i !== here ? undefined : i.href === path ? 'page' : 'true'} onClick={() => { if (list.current?.matches(':popover-open')) list.current.hidePopover() }}>
                      {i.icon && <Icon name={i.icon} />}{i.title}
                    </To>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  )
}
