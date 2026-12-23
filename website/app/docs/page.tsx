import type { Metadata } from 'next'
import { NAME } from '@/components/brand'
import { DocPage } from '@/components/doc-page'
import { docBySlug } from '@/components/docs'

export const metadata: Metadata = {
  title: `Documentation · ${NAME}`,
  description: `How to install ${NAME}, send it traces, logs, metrics, events and web sessions, use every part of it, and run it: configuration, security, retention and the API.`,
}

export default function Docs() {
  return <DocPage doc={docBySlug('')!} />
}
