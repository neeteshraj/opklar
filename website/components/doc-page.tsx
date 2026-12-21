import Link from 'next/link'
import { GITHUB } from './chrome'
import { DOCS, type Doc } from './docs'

const href = (slug: string) => (slug ? `/docs/${slug}` : '/docs')

/** One page of the documentation, with the pages before and after it. */
export function DocPage({ doc }: { doc: Doc }) {
  const i = DOCS.indexOf(doc)
  const prev = DOCS[i - 1]
  const next = DOCS[i + 1]
  return (
    <article className="doc">
      <span className="docs-group">{doc.group}</span>
      <h1>{doc.title}</h1>
      <p className="doc-lead">{doc.lead}</p>
      <div className="doc-body">{doc.body}</div>
      <nav className="doc-pager" aria-label="Previous and next">
        {prev ? (
          <Link href={href(prev.slug)}>
            <span>Previous</span>
            {prev.title}
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link href={href(next.slug)} className="next">
            <span>Next</span>
            {next.title}
          </Link>
        )}
      </nav>
      <p className="doc-edit">
        Something wrong or missing? <a href={`${GITHUB}/issues`}>Open an issue</a>.
      </p>
    </article>
  )
}
