import type { Metadata } from 'next'
import Link from 'next/link'
import { GITHUB } from '@/components/chrome'
import { Site } from '@/components/site'

export const metadata: Metadata = {
  title: 'Features · Oriel',
  description: 'Traces, logs, metrics, exceptions, service maps, dashboards, alerts and SLOs, Kubernetes, LLM calls, product analytics, log pipelines and source maps, linked together in one self-hosted console.',
}

/* Small pictures of each feature, drawn in markup: nothing here is a screenshot. */

function Waterfall() {
  const rows: [string, number, number, string][] = [
    ['GET /checkout', 0, 100, '#8b7bff'],
    ['PlaceOrder', 3, 92, '#3cc7f5'],
    ['SELECT stock', 10, 9, '#a3e635'],
    ['Reserve', 9, 24, '#3ecf8e'],
    ['Charge', 35, 46, '#f2a33a'],
    ['POST /authorize', 46, 10, '#f0607a'],
    ['POST /authorize', 57, 19, '#f2a33a'],
    ['INSERT orders', 82, 6, '#a3e635'],
  ]
  return (
    <div className="v-wf">
      {rows.map(([name, x, w, c], i) => (
        <div key={i} className="r">
          <span className="mono" style={{ paddingLeft: [0, 8, 16, 8, 8, 16, 16, 16][i] }}>{name}</span>
          <span className="track"><i style={{ left: `${x}%`, width: `${w}%`, background: c, animationDelay: `${i * 70}ms` }} /></span>
        </div>
      ))}
    </div>
  )
}

function Logs() {
  const lines: [string, string, string][] = [
    ['INFO', 'info', 'order placed order_id=9921'],
    ['WARN', 'warn', 'authorize timed out, retrying'],
    ['INFO', 'info', 'charge captured 84.20 EUR'],
    ['ERROR', 'error', 'card declined order_id=9930'],
    ['DEBUG', 'debug', 'cache hit key=cart:5f1e'],
  ]
  return (
    <div className="v-logs mono">
      {lines.map(([lv, cls, msg], i) => (
        <div key={i}><span className="t">10:42:0{i}</span><span className={`lv ${cls}`}>{lv}</span>{msg}<span className="tr">trace ↗</span></div>
      ))}
    </div>
  )
}

function Spark() {
  const pts = [22, 30, 26, 38, 34, 46, 40, 58, 50, 62, 55, 70, 64, 78, 72, 84]
  const d = pts.map((v, i) => `${(i / (pts.length - 1)) * 300},${100 - v}`).join(' L')
  return (
    <svg className="v-spark" viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true">
      {[25, 50, 75].map((y) => <line key={y} x1="0" x2="300" y1={y} y2={y} />)}
      <path className="area" d={`M0,100 L${d} L300,100 Z`} />
      <path className="line" d={`M${d}`} />
    </svg>
  )
}

function Stack() {
  return (
    <div className="v-stack mono">
      <div className="h">TypeError: cannot read &apos;total&apos; of undefined</div>
      <div className="f">at <b>applyCoupon</b> src/cart/discount.ts:41</div>
      <div className="code">
        <span><em>40</em>  const cart = await load(id)</span>
        <span className="hit"><em>41</em>  return cart.total * rate</span>
        <span><em>42</em>{'}'}</span>
      </div>
      <div className="meta"><span>1,204 events</span><span>38 users</span><span className="bad">regressed in 2026.12.3</span></div>
    </div>
  )
}

function ServiceMap() {
  const nodes: [string, number, number][] = [
    ['web', 30, 60], ['gateway', 120, 60], ['checkout', 210, 60], ['payments', 310, 25], ['inventory', 310, 95], ['postgres', 410, 60], ['redis', 410, 120],
  ]
  const edges: [number, number][] = [[0, 1], [1, 2], [2, 3], [2, 4], [3, 5], [4, 5], [4, 6]]
  return (
    <svg className="v-map" viewBox="0 0 460 150" aria-hidden="true">
      {edges.map(([a, b], i) => {
        const [, x1, y1] = nodes[a]!
        const [, x2, y2] = nodes[b]!
        const mx = (x1 + x2) / 2
        const path = `M${x1 + 26},${y1} C${mx},${y1} ${mx},${y2} ${x2 - 26},${y2}`
        return (
          <g key={i}>
            <path d={path} className={i === 2 ? 'edge hot' : 'edge'} />
            <circle r="2.6" className={i === 2 ? 'pulse hot' : 'pulse'}>
              <animateMotion dur={`${2 + (i % 3) * 0.6}s`} repeatCount="indefinite" path={path} />
            </circle>
          </g>
        )
      })}
      {nodes.map(([n, x, y], i) => (
        <g key={n}>
          <rect x={x - 26} y={y - 11} width="52" height="22" rx="6" className={i === 3 ? 'node warn' : 'node'} />
          <text x={x} y={y + 3.5} textAnchor="middle">{n}</text>
        </g>
      ))}
    </svg>
  )
}

function Panels() {
  return (
    <div className="v-dash">
      <div className="p stat"><span>Requests</span><b>2.58M</b></div>
      <div className="p bars">{[40, 62, 50, 78, 66, 90, 72].map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</div>
      <div className="p donut"><svg viewBox="0 0 36 36"><circle r="14" cx="18" cy="18" /><circle r="14" cx="18" cy="18" className="a" strokeDasharray="52 88" /><circle r="14" cx="18" cy="18" className="b" strokeDasharray="24 88" strokeDashoffset="-52" /></svg></div>
      <div className="p list">{['checkout', 'search', 'auth'].map((s, i) => <span key={s}><em>{s}</em><i style={{ width: `${90 - i * 25}%` }} /></span>)}</div>
    </div>
  )
}

function Budget() {
  return (
    <div className="v-slo">
      <div className="row"><span>Checkout availability</span><b>99.9%</b></div>
      <div className="bar"><i style={{ width: '62%' }} /></div>
      <div className="row sub"><span>62% of error budget left</span><span className="burn">burning 2.1× in the last hour</span></div>
      <div className="alert"><i />Alert firing · p95 &gt; 800 ms on payments · to #oncall</div>
    </div>
  )
}

function Pods() {
  const states = 'ooooooooowoooooooooooooeoooooooowoooooooooooooooo'
  return (
    <div className="v-pods" aria-hidden="true">
      {states.split('').map((s, i) => <i key={i} className={s === 'w' ? 'warn' : s === 'e' ? 'err' : undefined} />)}
    </div>
  )
}

function Tokens() {
  return (
    <div className="v-tokens" aria-hidden="true">
      {[30, 44, 38, 60, 52, 74, 66, 82, 70, 58, 64, 48].map((h, i) => (
        <span key={i} style={{ height: `${h}%` }}>
          <i style={{ flex: 5 }} />
          <i style={{ flex: 2 }} />
          <i style={{ flex: 3 }} />
        </span>
      ))}
    </div>
  )
}

function Funnel() {
  const steps: [string, number][] = [['Viewed product', 100], ['Added to cart', 46], ['Checkout', 21], ['Paid', 14]]
  return (
    <div className="v-funnel">
      {steps.map(([name, v]) => (
        <div key={name}><span>{name}</span><i style={{ width: `${v}%` }} /><b>{v}%</b></div>
      ))}
    </div>
  )
}

function Pipeline() {
  return (
    <div className="v-pipe mono">
      <div className="in">{'{"level":"error","msg":"payment failed for ann@example.com"}'}</div>
      <div className="steps-row"><span>parse JSON</span><span>level from level</span><span>mask emails</span></div>
      <div className="out"><span className="lv error">ERROR</span>payment failed for <b>[email]</b></div>
    </div>
  )
}

function SourceMap() {
  return (
    <div className="v-smap mono">
      <div className="min">at t (app.3f9a1c.min.js:1:18423)</div>
      <div className="arrow">↓ release 2026.12.3</div>
      <div className="orig">at <b>applyCoupon</b> (src/cart/discount.ts:41:12)</div>
    </div>
  )
}

const FEATURES: { n: string; title: string; text: string; tags: string[]; span: number; visual: React.ReactNode }[] = [
  { n: '01', title: 'Traces and APM', text: 'Rate, errors and p50 to p99 for every service and operation, with Apdex and the operations you mark as key. Every request as a waterfall or a flame graph, with its critical path.', tags: ['waterfall', 'flame graph', 'Apdex'], span: 4, visual: <Waterfall /> },
  { n: '02', title: 'Logs', text: 'Search, filter and tail live. Every line carries its trace, one click from the request that wrote it.', tags: ['live tail', 'trace links'], span: 2, visual: <Logs /> },
  { n: '03', title: 'Metrics', text: 'Explore any metric you send, plus runtime and connection-pool views with no setup.', tags: ['gauges', 'histograms'], span: 2, visual: <Spark /> },
  { n: '04', title: 'Exceptions', text: 'Grouped by cause, with the service where each started, the release that brought it back, and the line of code.', tags: ['grouping', 'regressions'], span: 2, visual: <Stack /> },
  { n: '05', title: 'Alerts and SLOs', text: 'Thresholds, anomalies, new exceptions and regressions to email, Slack or webhooks. SLOs show budget left and burn rate.', tags: ['burn rate', 'silencing'], span: 2, visual: <Budget /> },
  { n: '06', title: 'Service map', text: 'What calls what, drawn from spans: services, databases, caches, queues and external APIs, highlighted by kind, health or protocol.', tags: ['no config', 'health'], span: 4, visual: <ServiceMap /> },
  { n: '07', title: 'Kubernetes and hosts', text: 'Nodes, pods and hosts with CPU, memory, disk and network, linked to the services they run.', tags: ['nodes', 'pods'], span: 2, visual: <Pods /> },
  { n: '08', title: 'Dashboards', text: 'Line, bar, stat, pie, top-list and table panels with variables, live mode and JSON import and export.', tags: ['8 presets', 'variables'], span: 2, visual: <Panels /> },
  { n: '09', title: 'LLM calls', text: 'Every model call: tokens by kind, latency, failures by type and cost, compared with the period before.', tags: ['tokens', 'cost'], span: 2, visual: <Tokens /> },
  { n: '10', title: 'Product analytics', text: 'Count any event and split it by any property. Funnels show the drop at each step; retention, by cohort.', tags: ['funnels', 'retention'], span: 2, visual: <Funnel /> },
  { n: '11', title: 'Log pipelines', text: 'Parse, extract, rename, mask or drop logs before they are stored, with a preview on your own recent logs.', tags: ['mask', 'drop'], span: 3, visual: <Pipeline /> },
  { n: '12', title: 'Source maps', text: 'Upload maps in your build; minified browser stack traces come back as your own files, functions and lines.', tags: ['per release', 'CI upload'], span: 3, visual: <SourceMap /> },
]

const LINKED = ['Alert fires', 'The slow trace', 'Its span’s logs', 'The exception', 'The release', 'Your line of code']

export default function Features() {
  return (
    <Site>
      <section className="block page-top">
        <div className="wrap">
          <div className="page-head reveal">
            <div className="eyebrow">Features</div>
            <h1>Everything your system says, in one place.</h1>
            <p>Twelve views over the same data, joined by trace, service and release, so every question leads to the next answer instead of another tool.</p>
          </div>
          <div className="bento">
            {FEATURES.map((f) => (
              <article key={f.n} className={`feat reveal s${f.span}`}>
                <div className="feat-visual">{f.visual}</div>
                <div className="feat-text">
                  <span className="num">{f.n}</span>
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                  <div className="tags">{f.tags.map((t) => <span key={t} className="tag">{t}</span>)}</div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>
      <section className="block">
        <div className="wrap">
          <div className="head reveal">
            <h2>Every signal leads to the next.</h2>
            <p>An alert is the start of an answer, not the end of one. Each step is a click, not a new tab in another product.</p>
          </div>
          <ol className="linked reveal">
            {LINKED.map((l, i) => (
              <li key={l}><span className="num">{String(i + 1).padStart(2, '0')}</span>{l}</li>
            ))}
          </ol>
        </div>
      </section>
      <section className="closing">
        <div className="wrap">
          <h2 className="reveal">All of it, on your servers.</h2>
          <p className="reveal">Every feature here is in the MIT-licensed repository. Nothing is held back for a paid edition, because there is none.</p>
          <div className="ctas reveal">
            <Link className="btn primary" href="/self-host">Self-host Oriel</Link>
            <a className="btn" href={GITHUB} rel="noopener">Read the source</a>
          </div>
        </div>
      </section>
    </Site>
  )
}
