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
        <animateMotion dur={`${dur}s`} begin={`${-delay}s`} repeatCount="indefinite" path={d} />
      </circle>
    </g>
  )
}

const M = (...pts: [number, number][]) => `M${pts.map(pt).join(' L')}`

// The platform's tiles: what ingestion does, in its real terms. The front row and the right column are the
// doors sources come in by; the rest is what happens inside.
const TILES: [string, string][][] = [
  [['keys', 'checked'], ['limits', 'per project'], ['es bulk', '/_bulk']],
  [['redpanda', 'queued'], ['retries', 'never dropped'], ['remote write', '/api/v1/write']],
  [['otlp/http', ':8080'], ['otlp/grpc', ':50051'], ['cors', 'from browsers']],
]
const DOORS = new Set(['es bulk', 'remote write', 'otlp/http', 'otlp/grpc', 'cors'])

const FRONT = [
  { glyph: '</>', label: '// your services' },
  { glyph: '⎈', label: '// kubernetes' },
  { glyph: '◎', label: '// browser apps' },
]
const RIGHT = [
  { glyph: '≡', label: '// log shippers' },
  { glyph: '⚑', label: '// prometheus' },
]
const FRONT_X = [-40, 150, 340]
const RIGHT_Y = [-40, 190]
/** The middle of tile column (or row) k, in world units. */
const center = (k: number) => 14 + k * ((300 - 56) / 3 + 14) + (300 - 56) / 6

export function IsoFlow() {
  const T = 300 // platform size
  const tile = (T - 4 * 14) / 3
  const zp = 96 // platform top
  return (
    <svg className="iso" viewBox="0 0 1200 900" role="img" aria-label="Your services, browsers, Prometheus, log shippers and Kubernetes send to Oriel's ingestion, which queues and stores everything in your ClickHouse; your console reads it back">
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
      <Slab x={0} y={0} w={T} d={T} z={zp - 22} h={22} side="#4b5157" top="#141420" stroke="#3a3f45" r={20}>
        {TILES.map((row, j) =>
          row.map(([name, sub], i) => (
            <g key={name}>
              <rect x={14 + i * (tile + 14)} y={14 + j * (tile + 14)} width={tile} height={tile} rx={10} className={DOORS.has(name) ? 'iso-tile hot' : 'iso-tile'} />
              <text x={14 + i * (tile + 14) + 10} y={14 + j * (tile + 14) + tile - 24} className="iso-tile-name">{name}</text>
              <text x={14 + i * (tile + 14) + 10} y={14 + j * (tile + 14) + tile - 11} className="iso-tile-sub">{sub}</text>
            </g>
          )),
        )}
      </Slab>
      <text transform={plane(zp)} x={4} y={-12} className="iso-label">{'// oriel ingestion'}</text>

      {/* Batches go down into ClickHouse. */}
      {/* Down the platform's right edge, between its two doors, onto the logs slab: never across the tiles. */}
      <Wire d={M(P(T, 102, zp - 22), P(T, 102, 6))} dur={1.6} />
      <circle cx={P(T, 102, zp - 22)[0]} cy={P(T, 102, zp - 22)[1]} r="3" className="iso-node" />
      <text transform={plane(6)} x={T + 12} y={122} className="iso-label">{'// batched inserts'}</text>

      {/* In front: your services, Kubernetes and browsers, each wired to the face beside its door. */}
      {FRONT.map((f, k) => {
        // A row well in front, spaced wide, so cubes and labels stand clear; each wire runs to its door.
        const cx = FRONT_X[k]!
        const cy = 560
        const top = P(cx, cy + 25, 50)
        const door = P(center(k), T, zp - 11)
        return (
          <g key={f.label}>
            <Cube x={cx - 25} y={cy} s={50} glyph={f.glyph} label={f.label} />
            <Wire d={M(top, door)} delay={k * 0.7} dur={2.2} />
            <circle cx={door[0]} cy={door[1]} r="3.2" className="iso-node" />
          </g>
        )
      })}

      {/* To the right: Prometheus and log shippers, wired to the right face beside theirs. */}
      {RIGHT.map((f, k) => {
        const cy = RIGHT_Y[k]!
        const top = P(520 + 25, cy, 50)
        const door = P(T, center(k), zp - 11)
        return (
          <g key={f.label}>
            <Cube x={520} y={cy - 25} s={50} glyph={f.glyph} label={f.label} />
            <Wire d={M(top, door)} delay={0.4 + k * 0.9} dur={2.4} />
            <circle cx={door[0]} cy={door[1]} r="3.2" className="iso-node" />
          </g>
        )
      })}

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
      <path d={`M${P(FRONT_X[0]!, 585, 50)[0].toFixed(1)},200 L${pt(P(FRONT_X[0]!, 585, 50)).replace(',', ' ')}`} className="iso-wire thin" />
      <circle cx={P(FRONT_X[0]!, 585, 50)[0]} cy="200" r="3" className="iso-node" />
    </svg>
  )
}
