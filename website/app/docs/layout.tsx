import { DOCS, GROUPS } from '@/components/docs'
import { DocsNav } from '@/components/docs-nav'
import { Site } from '@/components/site'

const href = (slug: string) => (slug ? `/docs/${slug}` : '/docs')

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  const groups = GROUPS.map((name) => ({ name, pages: DOCS.filter((d) => d.group === name).map((d) => ({ href: href(d.slug), title: d.title })) }))
  return (
    <Site>
      <section className="docs wrap">
        <aside className="docs-side">
          <DocsNav groups={groups} />
        </aside>
        {children}
      </section>
    </Site>
  )
}
