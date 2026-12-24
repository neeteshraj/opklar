'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect } from 'react'

import { Mark, NAME } from './brand'
import { GITHUB } from './links'
import { Icon } from './mac'
import { closeBehind } from './tabs'

const LINKS = [
  { href: '/features', label: 'Features' },
  { href: '/sources', label: 'Integrations' },
  { href: '/docs', label: 'Docs' },
  { href: '/security', label: 'Security' },
  { href: '/faq', label: 'FAQ' },
]

const Brand = () => (
  <Link className="brand" href="/" aria-label={`${NAME}, home`}>
    <Mark size={25} />
    {NAME}
  </Link>
)

export function Nav() {
  const path = usePathname()
  // From this width on there are no menus to open. One that is open when a tablet is turned would be left behind.
  useEffect(() => {
    const wide = matchMedia('(min-width: 1001px)')
    const shut = () => document.querySelectorAll<HTMLElement>(':popover-open').forEach((p) => p.hidePopover())
    wide.addEventListener('change', shut)
    return () => wide.removeEventListener('change', shut)
  }, [])
  const links = LINKS.map((l) => (
    <Link key={l.href} href={l.href} aria-current={path === l.href || path.startsWith(`${l.href}/`) ? 'page' : undefined} onClick={(e) => e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover()}>
      {l.label}
    </Link>
  ))
  return (
    <header className="nav">
      <div className="wrap">
        <Brand />
        <nav className="nav-links" aria-label="Main">{links}</nav>
        <div className="nav-end">
          <a className="quiet" href={GITHUB} rel="noopener"><Icon name="github" />GitHub</a>
          <Link className="btn small primary" href="/self-host">Get started</Link>
          <button type="button" className="menu-open" popoverTarget="menu" aria-label="Menu"><Icon name="list-bullets" /></button>
        </div>
        <nav id="menu" className="menu" popover="auto" aria-label="Menu" onBlur={closeBehind}>
          {links}
          <a href={GITHUB} rel="noopener">GitHub</a>
        </nav>
      </div>
    </header>
  )
}

export function Footer() {
  return (
    <footer>
      <div className="wrap">
        <div>
          <Brand />
          <p>Open-source observability that runs on your own servers. The name is Danish for “clear it up”.</p>
        </div>
        <div>
          <h2>Product</h2>
          <ul>
            <li><Link href="/features">Features</Link></li>
            <li><Link href="/sources">Integrations</Link></li>
            <li><Link href="/security">Security</Link></li>
            <li><Link href="/faq">FAQ</Link></li>
          </ul>
        </div>
        <div>
          <h2>Run it</h2>
          <ul>
            <li><Link href="/self-host">Get started</Link></li>
            <li><Link href="/docs">Documentation</Link></li>
            <li><a href={`${GITHUB}/tree/main/charts/opklar`} rel="noopener">Helm chart</a></li>
            <li><a href={`${GITHUB}/releases`} rel="noopener">Releases</a></li>
          </ul>
        </div>
        <div>
          <h2>Project</h2>
          <ul>
            <li><a href={GITHUB} rel="noopener">Source code</a></li>
            <li><a href={`${GITHUB}/issues`} rel="noopener">Issues</a></li>
            <li><a href={`${GITHUB}/blob/main/LICENSE`} rel="noopener">MIT licence</a></li>
            <li><Link href="/privacy">Privacy</Link></li>
            <li><Link href="/terms">Terms</Link></li>
          </ul>
        </div>
        <div className="legal-line">
          <span>© 2026 {NAME} contributors</span>
          <span>The systems in the pictures are made up. This site sets no cookies and loads nothing from anyone else.</span>
        </div>
      </div>
    </footer>
  )
}
