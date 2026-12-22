import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { ImageResponse } from 'next/og'

export const alt = 'Oriel: open-source observability you host yourself'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

// The home page in one picture: the headline, and a trace with the span that broke.
const SPANS = [[0, 1200], [40, 1100], [90, 190], [300, 330], [560, 150], [730, 260], [1010, 130]]

export default async function Image() {
  const archivo = await readFile(path.join(process.cwd(), 'app/archivo-bold.woff'))
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#f2f4f5', color: '#101214', fontFamily: 'Archivo' }}>
      <div style={{ display: 'flex', alignItems: 'center', padding: '56px 56px 0', fontSize: 144, letterSpacing: -7, lineHeight: 1 }}>
        Find what
        <div style={{ display: 'flex', background: '#ff4b2b', borderRadius: 99, padding: '10px 38px 22px 32px', marginLeft: 24 }}>broke.</div>
      </div>
      <div style={{ display: 'flex', padding: '26px 60px 40px', fontSize: 34 }}>Oriel: open-source observability you host yourself</div>
      {SPANS.map(([x, w]) => (
        <div key={x} style={{ marginLeft: x, width: w, height: 28, marginBottom: 7, borderRadius: 14, background: x === 560 ? '#ff4b2b' : '#c5cbd0' }} />
      ))}
    </div>,
    { ...size, fonts: [{ name: 'Archivo', data: archivo, weight: 700 }] },
  )
}
