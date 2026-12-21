import type { Metadata } from 'next'
import { DocPage } from '@/components/doc-page'
import { docBySlug } from '@/components/docs'

export const metadata: Metadata = {
  title: 'Documentation · Oriel',
  description: 'How to install Oriel, send it traces, logs, metrics, events and web sessions, use every part of it, and run it: configuration, security, retention and the API.',
}

export default function Docs() {
  return <DocPage doc={docBySlug('')!} />
}
