import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { NAME } from '@/components/brand'
import { DocPage } from '@/components/doc-page'
import { DOCS, docBySlug } from '@/components/docs'

export const dynamicParams = false
export const generateStaticParams = () => DOCS.filter((d) => d.slug).map((d) => ({ slug: d.slug }))

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const doc = docBySlug((await params).slug)
  return doc ? { title: `${doc.title} · ${NAME} docs`, description: doc.lead } : {}
}

export default async function DocRoute({ params }: { params: Promise<{ slug: string }> }) {
  const doc = docBySlug((await params).slug)
  if (!doc) notFound()
  return <DocPage doc={doc} />
}
