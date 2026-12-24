import Link from 'next/link'

import { Icon } from './mac'

/** A widget on the desktop: its content, and under it the name of what it opens. */
function Widget({ name, to, size, look, children }: { name: string; to: string; size?: 'wide' | 'large'; look?: 'ink' | 'amber' | 'green' | 'map'; children: React.ReactNode }) {
  return (
    <Link href={`/features#${to}`} className={`widget rise ${size ?? ''}`}>
      <span className={`face ${look ?? ''}`}>{children}</span>
      <span className="name">{name}</span>
    </Link>
  )
}

const DAYS = Array.from({ length: 60 }, (_, i) => (i === 59 ? 'amber' : i === 9 ? 'red' : ''))
const PLACES: [string, number][] = [['Oslo', 41], ['Frankfurt', 38], ['Virginia', 97], ['São Paulo', 168], ['Singapore', 62]]
const BUDGETS: [string, number][] = [['Checkout', 62], ['Search', 9], ['Sign-in', 97], ['Mail', 88]]
// Tokens in each hour of the last day, the newest at the end: two before assistant 4.0, and the rest since.
const HOURS = [21, 20, 86, 88, 84, 89, 85, 87, 90, 86, 84, 88, 87, 85, 89, 86, 88, 84, 87, 86, 88, 85, 89, 87]
const RELEASES: [string, string, string][] = [['mail 2.2.0', 'watching', 'amber'], ['search 3.2.0', 'watching', 'amber'], ['images 2.1.0', 'worse', 'red'], ['web 5.0.0', 'better', 'green']]
const PODS = Array.from({ length: 48 }, (_, i) => i === 30)

// The map: [name, x, y, icon, broken], then which calls which.
const NODES: [string, number, number, string, boolean][] = [
  ['web', 74, 230, 'globe-simple', false],
  ['gateway', 214, 230, 'arrows-down-up', false],
  ['search', 354, 96, 'cube', true],
  ['checkout', 354, 230, 'cube', false],
  ['mail', 354, 364, 'cube', false],
  ['timetable-db', 508, 96, 'database', true],
  ['payment', 508, 230, 'cube', false],
  ['orders-db', 508, 364, 'database', false],
  ['bank', 640, 230, 'globe-simple', false],
]
const CALLS: [number, number, boolean][] = [[0, 1, false], [1, 2, false], [1, 3, false], [1, 4, false], [2, 5, true], [3, 7, false], [3, 6, false], [6, 8, false]]

const ring = (share: number) => ({ strokeDasharray: `${share} 100` })

/** What calls what, with dots on their way from caller to called. Red is the search that got slow, and the database it waits for. */
export const ServiceMap = () => (
  <svg className="service-map" viewBox="0 0 700 470" aria-hidden="true">
    {CALLS.map(([a, b, bad]) => {
      const [, x1, y1] = NODES[a]!
      const [, x2, y2] = NODES[b]!
      const mid = (x1 + x2) / 2
      const d = `M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`
      return <g key={`${a}-${b}`} className={bad ? 'bad' : undefined}><path d={d} /><path className="dots" d={d} /></g>
    })}
    {NODES.map(([n, x, y, icon, bad]) => (
      <g key={n} transform={`translate(${x} ${y})`} className={bad ? 'bad' : undefined}>
        <circle r="27" />
        <use href={`/icons.svg#${icon}`} x="-11" y="-11" width="22" height="22" />
        <text y="48">{n}</text>
      </g>
    ))}
  </svg>
)

export function Widgets() {
  return (
    <div className="widgets">
      <Widget name="Uptime" to="uptime-and-synthetics" size="wide">
        <span className="top"><b>lomme.example</b><small><i className="lamp" />Up, last 60 days</small></span>
        <span className="days">{DAYS.map((d, i) => <i key={i} className={d} />)}</span>
        <span className="places">{PLACES.map(([p, ms]) => <span key={p}><b>{ms} ms</b>{p}</span>)}</span>
      </Widget>
      <Widget name="SLOs" to="slos" look="ink">
        <span className="rings">
          {BUDGETS.map(([n, left]) => (
            <span key={n}>
              <svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15.9" /><circle cx="18" cy="18" r="15.9" pathLength="100" className={left < 25 ? 'amber' : ''} style={ring(left)} /></svg>
              <b>{left}%</b>
              {n}
            </span>
          ))}
        </span>
      </Widget>
      <Widget name="Alerts and on-call" to="alerts">
        <span className="day"><small>Tuesday</small><b>8</b></span>
        <span className="shift now"><b>Jonas</b>on call until 09:00</span>
        <span className="shift alert"><b>Search is slow</b>paged at 14:04</span>
      </Widget>
      <Widget name="Service map" to="service-map" size="large" look="map">
        <ServiceMap />
      </Widget>
      <Widget name="LLM calls" to="llm-calls" size="wide" look="amber">
        <span className="top"><span>Tokens in a day<b className="big">137 M</b></span><small>12,400 calls, $316.38</small></span>
        <span className="hours">{HOURS.map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</span>
      </Widget>
      <Widget name="Deployments" to="deployments">
        <span className="releases">{RELEASES.map(([n, how, light]) => <span key={n}><i className={`lamp ${light}`} /><b>{n}</b><em>{how}</em></span>)}</span>
      </Widget>
      <Widget name="Kubernetes" to="kubernetes-and-hosts" look="green">
        <span className="pods">{PODS.map((bad, i) => <i key={i} className={bad ? 'red' : undefined} />)}</span>
        <span className="line"><Icon name="cube" /><b>48 pods</b>1 restarting</span>
      </Widget>
    </div>
  )
}
