import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { ImageResponse } from 'next/og'

import { Mark, NAME } from '@/components/brand'

export const alt = `${NAME}: when it breaks, see why`
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

// The top of the home page in one picture: the headline, and a line that jumps, in a window.
const CALM = 'M0 176L60 172L120 178L180 174L240 177L300 173L360 176L420 174L480 176L540 175'
const BROKEN = 'M540 175L556 34L620 40L680 28L740 38L800 30L860 41L920 32L980 39L1040 31L1080 36'

export default async function Image() {
  const font = await readFile(path.join(process.cwd(), 'app/host-grotesk-600.woff'))
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#f0f2f4', color: '#0c0e12', fontFamily: 'Host' }}>
      <div style={{ display: 'flex', flexDirection: 'column', margin: '60px 60px 0', height: 640, borderRadius: 34, background: '#fff', boxShadow: '0 0 0 1px rgba(12,14,18,.12), 0 30px 70px rgba(24,32,52,.18)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, padding: '44px 52px 0', fontSize: 44, letterSpacing: -1.6 }}>
          <Mark size={52} />
          {NAME}
        </div>
        <div style={{ display: 'flex', padding: '30px 48px 0', fontSize: 92, letterSpacing: -5, lineHeight: 1 }}>When it breaks, see why.</div>
        <div style={{ display: 'flex', padding: '18px 52px 0', fontSize: 34, letterSpacing: -0.7, color: '#525863' }}>Open-source observability on your own servers</div>
        <svg width="1080" height="236" viewBox="0 0 1080 236" style={{ marginTop: 48 }}>
          <path d={`${CALM}L540 236L0 236Z`} fill="#f1f2f3" />
          <path d={`${BROKEN}L1080 236L540 236Z`} fill="#ffe4e2" />
          <path d={CALM} fill="none" stroke="#0c0e12" strokeWidth="5" />
          <path d={BROKEN} fill="none" stroke="#ff5f57" strokeWidth="6" />
        </svg>
      </div>
    </div>,
    { ...size, fonts: [{ name: 'Host', data: font, weight: 600 }] },
  )
}
