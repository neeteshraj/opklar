'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'

export const GITHUB = 'https://github.com/neeteshraj/oriel'

export function GitHubIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}

/** The top bar: clear over the hero, solid once the page scrolls. Legal pages pass `solid`. */
const LINKS = [
  { href: '/features', label: 'Features' },
  { href: '/sources', label: 'Sources' },
  { href: '/docs', label: 'Docs' },
  { href: '/security', label: 'Security' },
  { href: '/faq', label: 'FAQ' },
]

export function Nav({ solid = false }: { solid?: boolean }) {
  const path = usePathname()
  const [scrolled, setScrolled] = useState(solid)
  useEffect(() => {
    if (solid) return
    const on = () => setScrolled(scrollY > 10)
    on()
    addEventListener('scroll', on, { passive: true })
    return () => removeEventListener('scroll', on)
  }, [solid])
  return (
    <header className={`nav${scrolled ? ' solid' : ''}`}>
      <div className="wrap">
        <Link className="brand" href="/" aria-label="Oriel home">
          <img src="/icon.svg" alt="" width={24} height={24} />
          Oriel
        </Link>
        <nav className="nav-links" aria-label="Sections">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} aria-current={path === l.href || (l.href === '/docs' && path.startsWith('/docs/')) ? 'page' : undefined}>
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="nav-end">
          <a className="btn small" href={GITHUB} rel="noopener">
            <GitHubIcon />
            <span className="gh-label">GitHub</span>
          </a>
          <Link className="btn small primary" href="/self-host" aria-current={path === '/self-host' ? 'page' : undefined}>
            Self-host
          </Link>
        </div>
      </div>
    </header>
  )
}

export function Footer() {
  return (
    <footer>
      <div className="wrap">
        <div>
          <Link className="brand" href="/">
            <img src="/icon.svg" alt="" width={24} height={24} />
            Oriel
          </Link>
          <p style={{ maxWidth: '36ch', marginTop: 14 }}>Open-source, self-hosted observability. Built in the open by its contributors.</p>
        </div>
        <div>
          <h4>Project</h4>
          <ul>
            <li><a href={GITHUB} rel="noopener">Source code</a></li>
            <li><a href={`${GITHUB}/issues`} rel="noopener">Issues</a></li>
            <li><a href={`${GITHUB}/releases`} rel="noopener">Releases</a></li>
            <li><Link href="/features">Features</Link></li>
            <li><Link href="/security">Security and compliance</Link></li>
            <li><Link href="/faq">FAQ</Link></li>
            <li><a href={`${GITHUB}/blob/main/LICENSE`} rel="noopener">MIT licence</a></li>
          </ul>
        </div>
        <div>
          <h4>Run it</h4>
          <ul>
            <li><Link href="/self-host">Self-host</Link></li>
            <li><a href={`${GITHUB}/tree/main/charts/oriel`} rel="noopener">Helm chart</a></li>
            <li><Link href="/docs">Documentation</Link></li>
          </ul>
        </div>
        <div>
          <h4>Legal</h4>
          <ul>
            <li><Link href="/privacy">Privacy policy</Link></li>
            <li><Link href="/terms">Terms of service</Link></li>
          </ul>
        </div>
        <div className="legal-line">
          <span>© 2026 Oriel contributors · MIT licence</span>
          <span>No cookies. No trackers. No third-party requests.</span>
        </div>
      </div>
    </footer>
  )
}

/** The frame of a legal page: a table of contents beside the article. */
export function LegalPage({ title, updated, toc, children }: { title: string; updated: string; toc: [string, string][]; children: React.ReactNode }) {
  return (
    <>
      <a className="skip" href="#content">Skip to content</a>
      <Nav solid />
      <main className="legal" id="content">
        <div className="wrap">
          <aside aria-label="On this page">
            <h4>On this page</h4>
            <ol>
              {toc.map(([id, label], i) => (
                <li key={id}><a href={`#${id}`}>{i + 1}. {label}</a></li>
              ))}
            </ol>
          </aside>
          <article>
            <h1>{title}</h1>
            <div className="meta">Effective {updated} · Last updated {updated}</div>
            {children}
          </article>
        </div>
      </main>
      <Footer />
    </>
  )
}
