import { ImageResponse } from 'next/og'

export const alt = 'Oriel: open-source observability you host yourself'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

// The mark's bars, as on the site: the letter O drawn in spans.
const BARS = [[10.29, 2.8, 11.42], [5.22, 7.48, 21.56], [3.41, 12.16, 6.15], [22.44, 12.16, 6.15], [3.41, 16.84, 6.15], [22.44, 16.84, 6.15], [5.22, 21.52, 21.56], [10.29, 26.2, 11.42]]

export default function Image() {
  const u = 12
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', background: '#09090d', color: '#f3f1ea', padding: 80, alignItems: 'center', justifyContent: 'space-between' }}>
      <div style={{ display: 'flex', flexDirection: 'column', maxWidth: 640 }}>
        <div style={{ fontSize: 30, color: '#9a8dff', marginBottom: 28 }}>Oriel</div>
        <div style={{ fontSize: 74, lineHeight: 1.02, letterSpacing: -2 }}>Open-source observability you host yourself.</div>
        <div style={{ fontSize: 26, color: '#a3a1ad', marginTop: 32 }}>MIT licensed · Never phones home · OpenTelemetry native</div>
      </div>
      <div style={{ display: 'flex', position: 'relative', width: 32 * u, height: 32 * u }}>
        {BARS.map(([x, y, w]) => (
          <div key={`${x}-${y}`} style={{ position: 'absolute', left: x * u, top: y * u, width: w * u, height: 3 * u, borderRadius: 1.5 * u, background: 'linear-gradient(135deg, #22c3ff, #4e74f8 50%, #8b3dff)' }} />
        ))}
      </div>
    </div>,
    size,
  )
}
