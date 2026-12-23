import { DOCS, GROUPS } from '@/components/docs'
import { Side } from '@/components/side'
import { Site } from '@/components/site'

const groups = GROUPS.map((name) => ({ name, items: DOCS.filter((d) => d.group === name).map((d) => ({ href: d.slug ? `/docs/${d.slug}` : '/docs', title: d.title })) }))

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <Site list>
      <div className="wrap beside pages">
        <Side label="Documentation" groups={groups} />
        {children}
      </div>
    </Site>
  )
}
