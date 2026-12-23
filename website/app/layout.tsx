import type { Metadata, Viewport } from 'next'

import { NAME } from '@/components/brand'
// All of it here, in one file that is loaded once: each page's own rules start with its own class.
import './globals.css'
import './inner.css'
import './features.css'
import './home.css'
import '@rrweb/replay/dist/style.css'

export const metadata: Metadata = {
  metadataBase: new URL(process.env.SITE_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:3000')),
  title: `${NAME}: open-source observability on your own servers`,
  description: `When it breaks, see why. ${NAME} is open-source observability you run yourself: logs, metrics, traces, errors, session replay, uptime and on-call in one place. MIT licensed.`,
  icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }, { url: '/favicon-32.png', sizes: '32x32' }], apple: '/apple-touch-icon.png' },
  // Each page's own title and description stand on its card.
  openGraph: { type: 'website' },
  twitter: { card: 'summary_large_image' },
}

export const viewport: Viewport = { themeColor: '#ffffff', width: 'device-width', initialScale: 1 }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preload" href="/fonts/host-grotesk.woff2" as="font" type="font/woff2" crossOrigin="" />
      </head>
      <body>{children}</body>
    </html>
  )
}
