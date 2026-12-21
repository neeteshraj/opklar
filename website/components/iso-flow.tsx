// Where data goes, drawn in isometric: your sources (cubes) send to Oriel's ingestion (the raised platform),
// which stores into your ClickHouse (the slabs beneath); your console reads it back. Pure SVG; the moving dots
// are SVG animations, so the page runs no script for it.

/** World (x, y, z) to screen: x runs down-right, y down-left, z up. */
const OX = 600
const OY = 214
const C = 0.866
const P = (x: number, y: number, z = 0): [number, number] => [OX + (x - y) * C, OY + (x + y) * 0.5 - z]
const pt = (p: [number, number]) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`
/** Draws in the floor plane at height z: children use world x and y. */
const plane = (z: number) => `matrix(${C} 0.5 ${-C} 0.5 ${OX} ${OY - z})`

/** A raised slab with rounded corners: a stack of floor-plane outlines makes its side, then the top. */
function Slab({ x, y, w, d, z, h, side, top, stroke, r = 14, children }: { x: number; y: number; w: number; d: number; z: number; h: number; side: string; top: string; stroke: string; r?: number; children?: React.ReactNode }) {
  const layers = Array.from({ length: Math.max(1, Math.round(h / 1.5)) }, (_, i) => z + (i * h) / Math.max(1, Math.round(h / 1.5)))
  return (
    <g>
      {layers.map((lz) => (
        <rect key={lz} transform={plane(lz)} x={x} y={y} width={w} height={d} rx={r} fill={side} />
      ))}
      <g transform={plane(z + h)}>
        <rect x={x} y={y} width={w} height={d} rx={r} fill={top} stroke={stroke} strokeWidth="1.2" />
        {children}
      </g>
    </g>
  )
}

/** A cube with three shaded faces and a glyph on top. */
function Cube({ x, y, z = 0, s = 56, glyph, label }: { x: number; y: number; z?: number; s?: number; glyph: string; label: string }) {
  const top = [P(x, y, z + s), P(x + s, y, z + s), P(x + s, y + s, z + s), P(x, y + s, z + s)]
  const left = [P(x, y + s, z + s), P(x + s, y + s, z + s), P(x + s, y + s, z), P(x, y + s, z)]
  const right = [P(x + s, y, z + s), P(x + s, y + s, z + s), P(x + s, y + s, z), P(x + s, y, z)]
  return (
    <g className="iso-cube">
      <polygon points={left.map(pt).join(' ')} fill="#16161d" stroke="#2c2c3a" />
      <polygon points={right.map(pt).join(' ')} fill="#0e0e13" stroke="#2c2c3a" />
      <polygon points={top.map(pt).join(' ')} fill="#24242f" stroke="#3a3a4c" />
      <text transform={plane(z + s)} x={x + s / 2} y={y + s / 2 + 5} textAnchor="middle" className="iso-glyph">{glyph}</text>
      <text transform={plane(z)} x={x + s + 8} y={y + s + 14} className="iso-label">{label}</text>
    </g>
  )
}

/** A line that carries traffic: drawn, with a dot travelling along it. */
function Wire({ d, dashed, dur = 2.4, delay = 0 }: { d: string; dashed?: boolean; dur?: number; delay?: number }) {
  return (
    <g>
      <path d={d} className={dashed ? 'iso-wire dashed' : 'iso-wire'} />
      <circle r="3.4" className="iso-dot">
        <animateMotion dur={`${dur}s`} begin={`${delay}s`} repeatCount="indefinite" path={d} />
      </circle>
    </g>
  )
}

const M = (...pts: [number, number][]) => `M${pts.map(pt).join(' L')}`

// The platform's tiles: what ingestion does, in its real terms.
const TILES: [string, string][][] = [
  [['otlp/http', ':8080'], ['otlp/grpc', ':50051'], ['remote write', '/api/v1/write']],
  [['es bulk', '/_bulk'], ['events', '/v1/events/batch'], ['keys', 'checked']],
  [['limits', 'per project'], ['redpanda', 'queued'], ['retries', 'never dropped']],
]

export function IsoFlow() {
  const T = 300 // platform size
  const tile = (T - 4 * 14) / 3
  const zp = 96 // platform top
  return (
    <svg className="iso" viewBox="0 0 1200 860" role="img" aria-label="Your services, browsers, Prometheus, log shippers and Kubernetes send to Oriel's ingestion, which queues and stores everything in your ClickHouse; your console reads it back">
      <defs>
        <pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="8" stroke="#2a2a36" strokeWidth="2" />
        </pattern>
      </defs>

      {/* ClickHouse, beneath: four tables and more. */}
      <g>
        <Slab x={90} y={90} w={160} h={6} d={160} z={0} side="#0b0b10" top="#111117" stroke="#262632" r={12}>
          <text x={104} y={236} className="iso-floor">spans</text>
        </Slab>
        <Slab x={264} y={90} w={160} h={6} d={160} z={0} side="#0b0b10" top="#111117" stroke="#262632" r={12}>
          <text x={278} y={236} className="iso-floor">logs</text>
        </Slab>
        <Slab x={90} y={264} w={160} h={6} d={160} z={0} side="#0b0b10" top="#111117" stroke="#262632" r={12}>
          <text x={104} y={410} className="iso-floor">metric_points</text>
        </Slab>
        <rect transform={plane(0)} x={264} y={264} width={160} height={160} rx={12} fill="url(#hatch)" stroke="#2a2a36" strokeDasharray="4 4" />
        <text transform={plane(0)} x={278} y={410} className="iso-floor faint">exceptions · events</text>
        <text transform={plane(0)} x={90} y={446} className="iso-label">{'// clickhouse, on your servers'}</text>
      </g>

      {/* Ingestion: the raised platform, violet at the edge. */}
      <Slab x={0} y={0} w={T} d={T} z={zp - 22} h={22} side="#5a49ee" top="#141420" stroke="#3a3560" r={20}>
        {TILES.map((row, j) =>
          row.map(([name, sub], i) => (
            <g key={name}>
              <rect x={14 + i * (tile + 14)} y={14 + j * (tile + 14)} width={tile} height={tile} rx={10} className={name === 'otlp/http' ? 'iso-tile hot' : 'iso-tile'} />
              <text x={14 + i * (tile + 14) + 10} y={14 + j * (tile + 14) + tile - 24} className="iso-tile-name">{name}</text>
              <text x={14 + i * (tile + 14) + 10} y={14 + j * (tile + 14) + tile - 11} className="iso-tile-sub">{sub}</text>
            </g>
          )),
        )}
      </Slab>
      <text transform={plane(zp)} x={4} y={-12} className="iso-label">{'// oriel ingestion'}</text>

      {/* Batches go down into ClickHouse. */}
      <Wire d={M(P(250, 250, zp - 22), P(250, 250, 8))} dur={1.6} />
      <text transform={plane(40)} x={260} y={240} className="iso-label">{'// batched inserts'}</text>

      {/* Your services, and the settings that point them here. */}
      <Cube x={-70} y={440} glyph="</>" label="// your services" />
      <Wire d={M(P(-14, 440, 28), P(-14, 330, 28), P(0, 300, zp - 10))} delay={0.2} />
      <text transform={plane(28)} x={-6} y={420} className="iso-label">{'// otlp'}</text>

      {/* Browsers and Kubernetes, up and to the right. */}
      <Cube x={40} y={-250} glyph="◎" label="// browser apps" s={50} />
      <Wire d={M(P(65, -200, 25), P(65, -60, 25), P(65, 0, zp - 10))} delay={0.7} dur={2} />
      <Cube x={220} y={-230} glyph="⎈" label="// kubernetes" s={50} />
      <Wire d={M(P(245, -180, 25), P(245, -60, 25), P(245, 0, zp - 10))} delay={1.1} dur={2.2} />

      {/* Prometheus and log shippers, to the right. */}
      <Cube x={540} y={20} glyph="⚑" label="// prometheus" s={50} />
      <Wire d={M(P(540, 45, 25), P(380, 45, 25), P(T, 45, zp - 10))} delay={0.4} />
      <Cube x={560} y={170} glyph="≡" label="// filebeat · vector" s={50} />
      <Wire d={M(P(560, 195, 25), P(460, 195, 25), P(T, 195, zp - 10))} delay={1.4} dur={2.6} />

      {/* Your console reads it back, on your own address. */}
      <g>
        <Slab x={480} y={470} w={230} d={44} z={0} h={8} side="#0e0e13" top="#1b1b24" stroke="#34344a" r={10}>
          <text x={500} y={497} className="iso-url">oriel.your-company.internal</text>
        </Slab>
        <Wire d={M(P(424, 340, 6), P(500, 340, 6), P(500, 470, 8))} dashed dur={3} delay={0.5} />
        <text transform={plane(0)} x={480} y={536} className="iso-label">{'// your console reads it, on your address'}</text>
      </g>

      {/* The settings, in a panel like the one in your editor. */}
      <g transform="translate(30 30)">
        <rect width="384" height="170" rx="10" className="iso-code" />
        <text x="14" y="22" className="iso-code-h">.env</text>
        <text x="370" y="22" textAnchor="end" className="iso-code-live">live</text>
        {[
          ['# point any OpenTelemetry SDK here', 'c'],
          ['OTEL_EXPORTER_OTLP_ENDPOINT=', 'k', 'http://oriel.internal:8080'],
          ['OTEL_EXPORTER_OTLP_HEADERS=', 'k', 'x-api-key=$INGEST_KEY'],
          ['OTEL_SERVICE_NAME=', 'k', 'checkout'],
          ['', ''],
          ['# works with the Collector, Prometheus,', 'c'],
          ['# Filebeat, Vector, Fluent Bit, browsers …', 'c'],
        ].map(([a, kind, b], i) => (
          <text key={i} x="14" y={46 + i * 17} className="iso-code-l">
            <tspan className={kind === 'c' ? 'c' : 'k'}>{a}</tspan>
            {b && <tspan className="v">{b}</tspan>}
          </text>
        ))}
      </g>
      {/* From the panel down to the services it configures. */}
      <path d={`M${P(-42, 468, 56)[0].toFixed(1)},200 L${pt(P(-42, 468, 56)).replace(',', ' ')}`} className="iso-wire thin" />
      <circle cx={P(-42, 468, 56)[0]} cy="200" r="3" className="iso-node" />
    </svg>
  )
}
