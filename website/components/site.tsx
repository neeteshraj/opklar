import Link from 'next/link'

import { Mark } from './brand'
import { Footer, Nav } from './chrome'
import { Side } from './side'

/** Every page: the bar, the content, the footer. A page with a list beside its text names the text #content itself, so skipping skips the list too. */
export function Site({ children, className = 'sub', list }: { children: React.ReactNode; className?: string; list?: boolean }) {
  return (
    <>
      <a className="skip" href="#content">Skip to content</a>
      <Nav />
      <main id={list ? undefined : 'content'} className={className}>{children}</main>
      <Footer />
    </>
  )
}

/** The first words of an inner page. */
export const Top = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="top">
    <div className="wrap">
      <h1>{title}</h1>
      <p>{children}</p>
    </div>
  </section>
)

/** The last words of a page, and the way on. */
export const End = ({ children }: { children: string }) => (
  <section className="end">
    <div className="wrap rise">
      <Mark size={72} />
      <h2>{children}</h2>
      <Link className="btn primary" href="/self-host">Get started</Link>
    </div>
  </section>
)

/** A legal page: its contents beside the text. */
export const LegalPage = ({ title, updated, toc, children }: { title: string; updated: string; toc: [string, string][]; children: React.ReactNode }) => (
  <Site list>
    <div className="wrap beside pages">
      <Side label="On this page" groups={[{ items: toc.map(([id, name]) => ({ href: `#${id}`, title: name })) }]} />
      <article id="content" className="doc">
        <h1>{title}</h1>
        <p className="meta">Effective and last updated {updated}.</p>
        <div className="doc-body">{children}</div>
      </article>
    </div>
  </Site>
)
