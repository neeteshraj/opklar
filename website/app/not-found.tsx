import type { Metadata } from 'next'
import Link from 'next/link'

import { NAME } from '@/components/brand'
import { Site, Top } from '@/components/site'

export const metadata: Metadata = { title: `Page not found · ${NAME}` }

export default function NotFound() {
  return (
    <Site>
      <Top title="There is no page here.">
        The address is wrong, or the page has moved. Try the <Link href="/docs">documentation</Link> or <Link href="/">start again</Link>.
      </Top>
    </Site>
  )
}
