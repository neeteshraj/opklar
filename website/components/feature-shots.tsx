// Pieces of the console, drawn in its dark theme for the Features page. Invented figures; no screenshots.

const S = ['#8b7cff', '#22c3ff', '#ff9b4a', '#f472b6', '#4ade80', '#facc15', '#60a5fa', '#c9a27e']

/** The frame every picture sits in: the console's breadcrumb, and what is on the right of its bar. */
export function Frame({ crumb, right, children }: { crumb: string[]; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="cs fs-frame">
      <div className="fs-bar">
        <span className="fs-crumb">
          {crumb.map((c, i) => (
            <span key={c} className={i === crumb.length - 1 ? 'on' : undefined}>{c}</span>
          ))}
        </span>
        <span className="fs-right">{right}</span>
      </div>
      <div className="fs-body">{children}</div>
    </div>
  )
}

const Pill = ({ children, tone }: { children: React.ReactNode; tone?: 'ok' | 'err' | 'warn' | 'v' }) => <span className={`fs-pill${tone ? ` ${tone}` : ''}`}>{children}</span>

function spark(seed: number, n = 24) {
  return Array.from({ length: n }, (_, i) => 0.35 + 0.5 * Math.abs(Math.sin((i + seed) * 0.55)) * (0.7 + ((i * seed * 37) % 10) / 30))
}
function Spark({ values, color, w = 80, h = 18 }: { values: number[]; color: string; w?: number; h?: number }) {
  const max = Math.max(...values)
  const d = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - (v / max) * (h - 2) - 1).toFixed(1)}`).join(' L')
  return <svg width={w} height={h} aria-hidden="true"><path d={`M${d}`} fill="none" stroke={color} strokeWidth="1.3" /></svg>
}

export function ServicesShot() {
  const rows: [string, string, string, string, string, number, boolean][] = [
    ['checkout', S[0]!, '128/min', '0.31%', '412ms', 0.96, true],
    ['payments', S[2]!, '41.2/min', '6.12%', '1.84s', 0.71, true],
    ['search', S[1]!, '234/min', '0%', '88ms', 0.99, false],
    ['auth', S[3]!, '188/min', '0%', '31ms', 1, false],
    ['inventory', S[4]!, '96.1/min', '0.04%', '64ms', 0.98, false],
  ]
  return (
    <Frame crumb={['Observe', 'Services']} right={<Pill>Last 24 hours</Pill>}>
      <div className="fs-table">
        <div className="th"><span /><span>Service</span><span>Traffic</span><span>Requests</span><span>Errors</span><span>p95</span><span>Apdex</span></div>
        {rows.map(([n, c, r, e, p, a, key], i) => (
          <div key={n} className="tr">
            <span><i className={`dot${parseFloat(e) >= 5 ? ' bad' : ''}`} /></span>
            <span className="svc"><i style={{ background: c }} />{n}{key && <em className="star">★</em>}</span>
            <span><Spark values={spark(i + 1)} color={S[0]!} /></span>
            <span className="num">{r}</span>
            <span className={`num${parseFloat(e) >= 5 ? ' err' : ''}`}>{e}</span>
            <span className="num">{p}</span>
            <span className={`num ${a >= 0.94 ? 'ok' : a >= 0.85 ? '' : 'warn'}`}>{a.toFixed(2)}</span>
          </div>
        ))}
      </div>
    </Frame>
  )
}

export function TraceShot() {
  const spans: [string, string, number, number, number, string][] = [
    ['web', 'GET /checkout', 0, 0, 100, S[0]!],
    ['gateway', 'POST /api/orders', 1, 2, 95, S[6]!],
    ['checkout', 'PlaceOrder', 2, 4, 90, S[1]!],
    ['postgres', 'SELECT stock', 3, 10, 6, S[4]!],
    ['inventory', 'Reserve', 3, 9, 22, S[4]!],
    ['payments', 'Charge', 3, 34, 46, S[2]!],
    ['payments', 'POST /authorize', 4, 45, 10, '#ff6b81'],
    ['payments', 'POST /authorize', 4, 57, 19, S[2]!],
    ['postgres', 'INSERT orders', 3, 82, 5, S[4]!],
  ]
  return (
    <Frame crumb={['Observe', 'Traces', '4bf92f35…']} right={<><Pill>420 ms</Pill><Pill>25 spans</Pill><Pill tone="err">1 error</Pill></>}>
      <div className="fs-wf">
        <div className="axis"><span>0ms</span><span>105ms</span><span>210ms</span><span>315ms</span><span>420ms</span></div>
        {spans.map(([svc, name, depth, x, w, c], i) => (
          <div key={i} className={`r${i === 5 ? ' sel' : ''}`}>
            <span className="n" style={{ paddingLeft: depth * 12 }}><i style={{ background: c }} /><em>{svc}</em> {name}</span>
            <span className="t"><b style={{ left: `${x}%`, width: `${w}%`, background: c }} /></span>
          </div>
        ))}
      </div>
    </Frame>
  )
}

export function LogsShot() {
  const lines: [string, string, string, string][] = [
    ['10:42:07.112', 'ERROR', 'payments', 'card declined code=insufficient_funds order_id=9930'],
    ['10:42:06.981', 'WARN', 'payments', 'authorize timed out after 2000ms, retrying attempt=2'],
    ['10:42:06.540', 'INFO', 'checkout', 'order placed order_id=9921 items=3 total=84.20'],
    ['10:42:06.402', 'INFO', 'gateway', 'POST /api/orders 201 412ms'],
    ['10:42:06.388', 'DEBUG', 'checkout', 'cache hit key=cart:5f1e ttl=287s'],
    ['10:42:06.120', 'INFO', 'notify', 'receipt email queued template=order-confirmation'],
    ['10:42:05.997', 'WARN', 'inventory', 'slow query SELECT stock took 182ms'],
  ]
  return (
    <Frame crumb={['Observe', 'Logs']} right={<><span className="fs-search">service:payments OR level:error</span><Pill tone="ok">● Live</Pill></>}>
      <div className="fs-logs">
        {lines.map(([t, lv, svc, msg], i) => (
          <div key={i}>
            <span className="t">{t}</span>
            <span className={`lv ${lv.toLowerCase()}`}>{lv}</span>
            <span className="svc">{svc}</span>
            <span className="m">{msg}</span>
            <span className="tr">trace ↗</span>
          </div>
        ))}
      </div>
    </Frame>
  )
}

export function MetricsShot() {
  const series = [0, 1, 2].map((k) => Array.from({ length: 40 }, (_, i) => 30 + 18 * Math.sin((i + k * 7) / 5) + ((i * (k + 3) * 13) % 9) + k * 14))
  const max = Math.max(...series.flat())
  const W = 520
  const H = 150
  return (
    <Frame crumb={['Observe', 'Metrics']} right={<Pill>p95 · by http.route</Pill>}>
      <div className="fs-query"><span className="k">metric</span> http.server.request.duration <span className="k">agg</span> p95 <span className="k">group by</span> http.route</div>
      <div className="cs-legend fs-legend">
        <span className="l">Latest</span>
        {['/api/orders', '/cart/:id', '/search'].map((r, k) => (
          <span key={r}><i style={{ background: [S[0], S[1], S[2]][k] }} />{r} <b>{[412, 96, 88][k]}ms</b></span>
        ))}
      </div>
      <svg className="fs-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} />)}
        {series.map((v, k) => (
          <path key={k} d={`M${v.map((y, i) => `${(i / (v.length - 1)) * W},${H - (y / max) * (H - 8)}`).join(' L')}`} fill="none" stroke={[S[0], S[1], S[2]][k]} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
    </Frame>
  )
}

export function ExceptionShot() {
  return (
    <Frame crumb={['Observe', 'Exceptions', 'TypeError']} right={<><Pill tone="err">regressed</Pill><Pill>2026.12.3</Pill></>}>
      <div className="fs-exc">
        <div className="h">TypeError: Cannot read properties of undefined (reading &apos;total&apos;)</div>
        <div className="stats"><span><b>1,204</b> events</span><span><b>38</b> users</span><span>started in <b>payments</b></span><span>3 of 4 frames mapped</span></div>
        <div className="frame"><b>applyCoupon</b> src/cart/discount.ts:41:12</div>
        <div className="code">
          <span><em>39</em>{'export async function applyCoupon(id, rate) {'}</span>
          <span><em>40</em>{'  const cart = await load(id)'}</span>
          <span className="hit"><em>41</em>{'  return cart.total * rate'}</span>
          <span><em>42</em>{'}'}</span>
        </div>
        <div className="frame dim"><b>checkout</b> src/cart/checkout.ts:18:9</div>
      </div>
    </Frame>
  )
}

export function LlmShot() {
  return (
    <Frame crumb={['Observe', 'LLM']} right={<Pill>Last 24 hours</Pill>}>
      <div className="fs-stats">
        <div><span>Calls</span><b>12.4K</b><em className="up">+48.7%</em></div>
        <div><span>Success rate</span><b>99.1%</b><em className="ok">+0.4 pts</em></div>
        <div><span>Tokens</span><b>18.2M</b><em>+22.0%</em></div>
        <div><span>Cost</span><b>$41.80</b><em>as reported</em></div>
      </div>
      <div className="fs-tokens" aria-hidden="true">
        {Array.from({ length: 30 }, (_, i) => {
          const h = 30 + 55 * Math.abs(Math.sin(i / 4.5)) + ((i * 7) % 10)
          return (
            <span key={i} style={{ height: `${h}%` }}>
              <i style={{ flex: 5, background: S[0] }} />
              <i style={{ flex: 2, background: '#c9c2ff' }} />
              <i style={{ flex: 3, background: S[1] }} />
            </span>
          )
        })}
      </div>
    </Frame>
  )
}

export function MapShot() {
  const nodes: [string, number, number, string][] = [
    ['web', 60, 110, 'svc'], ['gateway', 170, 110, 'gw'], ['checkout', 285, 110, 'svc'], ['payments', 400, 50, 'warn'], ['inventory', 400, 170, 'svc'],
    ['card-network', 515, 30, 'ext'], ['postgres', 515, 110, 'db'], ['redis', 515, 190, 'db'], ['kafka', 285, 205, 'mq'],
  ]
  const edges: [number, number, string][] = [[0, 1, ''], [1, 2, ''], [2, 3, 'hot'], [2, 4, ''], [3, 5, 'hot'], [3, 6, ''], [4, 6, ''], [4, 7, ''], [2, 8, '']]
  return (
    <Frame crumb={['Systems', 'Service map']} right={<><Pill tone="v">Databases</Pill><Pill>External</Pill><Pill>Unhealthy</Pill></>}>
      <svg className="fs-map" viewBox="0 0 580 240" aria-hidden="true">
        {edges.map(([a, b, hot], i) => {
          const [, x1, y1] = nodes[a]!
          const [, x2, y2] = nodes[b]!
          const mx = (x1 + x2) / 2
          const d = `M${x1 + 34},${y1} C${mx},${y1} ${mx},${y2} ${x2 - 34},${y2}`
          return (
            <g key={i}>
              <path d={d} className={`e ${hot}`} />
              <circle r="2.6" className={`p ${hot}`}><animateMotion dur={`${2 + (i % 3) * 0.5}s`} begin={`${-i * 0.3}s`} repeatCount="indefinite" path={d} /></circle>
            </g>
          )
        })}
        {nodes.map(([n, x, y, kind]) => (
          <g key={n}>
            <rect x={x - 34} y={y - 13} width="68" height="26" rx="7" className={`n ${kind}`} />
            <text x={x} y={y + 4} textAnchor="middle">{n}</text>
          </g>
        ))}
      </svg>
    </Frame>
  )
}

export function InfraShot() {
  const nodes: [string, number, number, number][] = [['node-a', 62, 71, 34], ['node-b', 48, 55, 31], ['node-c', 91, 83, 33]]
  return (
    <Frame crumb={['Systems', 'Infrastructure']} right={<><Pill>3 nodes</Pill><Pill>98 pods</Pill></>}>
      <div className="fs-infra">
        {nodes.map(([n, cpu, mem, pods]) => (
          <div key={n} className="node">
            <div className="h"><b>{n}</b><span>{pods} pods</span></div>
            <div className="bar"><span>CPU</span><i><b style={{ width: `${cpu}%` }} className={cpu > 85 ? 'warn' : undefined} /></i><em>{cpu}%</em></div>
            <div className="bar"><span>Memory</span><i><b style={{ width: `${mem}%` }} /></i><em>{mem}%</em></div>
            <div className="pods">{Array.from({ length: pods }, (_, i) => <i key={i} className={n === 'node-c' && i === 7 ? 'err' : n === 'node-a' && i === 12 ? 'warn' : undefined} />)}</div>
          </div>
        ))}
      </div>
    </Frame>
  )
}

export function DepsShot() {
  const rows: [string, string, string, string, string][] = [
    ['postgres', 'SELECT', 'orders', '4.2ms', '0%'],
    ['postgres', 'INSERT', 'payments', '12.8ms', '0%'],
    ['redis', 'GET', 'session:*', '0.4ms', '0%'],
    ['https://api.card-network.example', 'POST /authorize', '', '1.84s', '6.1%'],
    ['kafka', 'publish', 'order.placed', '2.1ms', '0%'],
  ]
  return (
    <Frame crumb={['Systems', 'Datastores and external']} right={<Pill>p95</Pill>}>
      <div className="fs-table deps">
        <div className="th"><span>Target</span><span>Operation</span><span>Table / topic</span><span>p95</span><span>Errors</span></div>
        {rows.map(([t, op, tb, p, e]) => (
          <div key={t + op} className="tr">
            <span className="svc">{t}</span>
            <span className="num">{op}</span>
            <span className="num dim">{tb || '–'}</span>
            <span className="num">{p}</span>
            <span className={`num${parseFloat(e) > 1 ? ' err' : ''}`}>{e}</span>
          </div>
        ))}
      </div>
    </Frame>
  )
}

export function DashboardShot() {
  return (
    <Frame crumb={['Monitor', 'Dashboards', 'Checkout health']} right={<><Pill>env: production</Pill><Pill>service: checkout</Pill></>}>
      <div className="fs-dash">
        <div className="p stat"><span>Requests</span><b>2.58M</b><em className="ok">+12.4%</em></div>
        <div className="p stat"><span>Error rate</span><b>0.21%</b><em className="err">+0.03 pts</em></div>
        <div className="p wide bars">{[40, 62, 50, 78, 66, 90, 72, 58, 84, 70, 64, 88, 76, 60].map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</div>
        <div className="p donut"><svg viewBox="0 0 36 36"><circle r="14" cx="18" cy="18" /><circle r="14" cx="18" cy="18" className="a" strokeDasharray="52 88" /><circle r="14" cx="18" cy="18" className="b" strokeDasharray="24 88" strokeDashoffset="-52" /></svg></div>
        <div className="p list">{['/api/orders', '/cart/:id', '/search', '/session'].map((s, i) => <span key={s}><em>{s}</em><i style={{ width: `${92 - i * 20}%` }} /></span>)}</div>
      </div>
    </Frame>
  )
}

export function AlertsShot() {
  const rules: [string, string, string, string][] = [
    ['p95 latency on payments > 800 ms', 'firing', 'err', 'Slack #oncall'],
    ['New exception in checkout', 'firing', 'err', 'email'],
    ['Error rate anomaly on search', 'ok', 'ok', 'webhook'],
    ['Disk usage on node-c > 85%', 'silenced', 'warn', 'until 14:00'],
  ]
  return (
    <Frame crumb={['Monitor', 'Alerts']} right={<Pill tone="err">2 firing</Pill>}>
      <div className="fs-alerts">
        {rules.map(([name, state, tone, to]) => (
          <div key={name}>
            <i className={tone} />
            <span className="n">{name}</span>
            <span className={`s ${tone}`}>{state}</span>
            <span className="to">{to}</span>
          </div>
        ))}
      </div>
    </Frame>
  )
}

export function SloShot() {
  return (
    <Frame crumb={['Monitor', 'SLOs']} right={<Pill tone="warn">burning fast</Pill>}>
      <div className="fs-slo">
        <div className="row"><b>Checkout availability</b><span>99.9% over 30 days</span></div>
        <div className="budget"><i style={{ width: '62%' }} /></div>
        <div className="row sub"><span>62% of the error budget left</span><span>16.7 h of 27.0 h</span></div>
        <div className="burns">
          <div><span>Burn, last hour</span><b className="warn">2.1×</b></div>
          <div><span>Burn, last 6 hours</span><b>1.3×</b></div>
          <div><span>Good requests</span><b>99.93%</b></div>
        </div>
      </div>
    </Frame>
  )
}

export function ProductShot2() {
  const steps: [string, number, string][] = [['Viewed product', 100, '48,210'], ['Added to cart', 46, '22,177'], ['Started checkout', 21, '10,124'], ['Paid', 14, '6,749']]
  const cohort = [100, 42, 31, 26, 22, 20]
  return (
    <Frame crumb={['Product', 'Funnels']} right={<Pill>conversion 14.0%</Pill>}>
      <div className="fs-funnel">
        {steps.map(([n, v, c]) => (
          <div key={n}>
            <span className="n">{n}</span>
            <span className="bar"><i style={{ width: `${v}%` }} /></span>
            <span className="num">{c}</span>
            <span className="num dim">{v}%</span>
          </div>
        ))}
      </div>
      <div className="fs-cohort">
        <span className="l">Retention, week by week</span>
        {cohort.map((v, i) => <i key={i} style={{ opacity: 0.25 + v / 130 }}>{v}%</i>)}
      </div>
    </Frame>
  )
}

export function PipelineShot() {
  return (
    <Frame crumb={['Pipeline', 'Log pipelines', 'Parse checkout JSON']} right={<Pill tone="ok">on</Pill>}>
      <div className="fs-pipe">
        <div className="steps">
          {['Parse JSON · the message', 'Set level from level', 'Set message from msg', 'Mask [\\w.+-]+@… → [email]'].map((s, i) => (
            <span key={s}><em>{i + 1}</em>{s}</span>
          ))}
        </div>
        <div className="sample">
          <div className="t">10:42:07 · payments <span className="lv">info → <b>error</b></span></div>
          <div className="before">{'{"level":"error","msg":"payment failed for ann@example.com","order":{"id":"o-77"}}'}</div>
          <div className="after">payment failed for [email]</div>
          <div className="attrs"><span>level=error</span><span>order.id=o-77</span></div>
        </div>
      </div>
    </Frame>
  )
}

export function StreamShot() {
  const events: [string, string, string][] = [
    ['checkout_completed', 'u_42', 'total=84.20'],
    ['add_to_cart', 'anon_9f1', 'sku=a-1'],
    ['page_view', 'anon_77c', 'path=/pricing'],
    ['signup', 'u_43', 'plan=team'],
  ]
  return (
    <Frame crumb={['Pipeline', 'Event stream']} right={<><Pill tone="ok">● 312/s</Pill><Pill>0 dead letters</Pill></>}>
      <div className="fs-stream">
        {events.map(([e, who, p], i) => (
          <div key={e}>
            <span className="t">10:42:0{7 - i}</span>
            <span className="e">{e}</span>
            <span className="w">{who}</span>
            <span className="p">{p}</span>
          </div>
        ))}
        <div className="dlq"><b>Dead letters</b> keep what could not be stored, with the reason, so nothing is dropped silently.</div>
      </div>
    </Frame>
  )
}

export function ReplayShot() {
  const crumbs: [string, string, string, string][] = [['0:00', 'Opened', '/checkout', ''], ['0:12', 'Clicked', '“Refresh cart”', ''], ['0:18', 'Clicked', '“Pay”', ''], ['0:19', 'POST 500', '/api/pay', 'bad'], ['0:19', 'Error', 'payment failed', 'bad']]
  return (
    <Frame crumb={['Product', 'Replays', 's_e9f1…']} right={<Pill tone="err">1 error</Pill>}>
      <div className="fs-replay">
        <div className="rp-stage">
          <div className="rp-bar"><span className="num">shop.example.com/checkout</span><span className="good">Form fields masked</span></div>
          <div className="rp-page">
            <b>Checkout</b>
            <span>Card number <em>••••••••••••••••</em></span>
            <span>Password <em>••••••••</em></span>
            <span className="rp-btns"><i>Refresh cart</i><i className="on">Pay</i></span>
            <span className="rp-fail">payment failed: 500</span>
          </div>
          <div className="rp-cursor" />
        </div>
        <div className="rp-side">
          <div className="rp-tabs"><b>Breadcrumbs</b><span>Console</span><span>Network</span><span>Errors</span></div>
          {crumbs.map(([t, what, detail, tone]) => (
            <div key={t + what}>
              <span className="num dim">{t}</span>
              <span><span className={tone}>{what}</span> <span className="dim">{detail}</span></span>
              {what === 'POST 500' && <span className="rp-trace">Trace</span>}
            </div>
          ))}
        </div>
        <div className="rp-scrub"><i style={{ width: '62%' }} /><b style={{ left: '58%' }} /></div>
      </div>
    </Frame>
  )
}

export function VitalsShot() {
  const cards: [string, string, string][] = [['LCP', '1.9 s', 'ok'], ['INP', '240 ms', 'warn'], ['CLS', '0.04', 'ok']]
  const pages: [string, string, string, string][] = [['/', '1.4 s', '120 ms', '0.02'], ['/products/:id', '2.1 s', '180 ms', '0.05'], ['/checkout', '3.2 s', '540 ms', '0.18']]
  const tone = (m: string, v: string) => {
    const n = Number.parseFloat(v) * (v.endsWith(' s') ? 1000 : 1)
    const [good, poor] = m === 'LCP' ? [2500, 4000] : m === 'INP' ? [200, 500] : [0.1, 0.25]
    return n <= good ? 'good' : n <= poor ? 'mid' : 'bad'
  }
  return (
    <Frame crumb={['Observe', 'Web vitals']} right={<Pill>75th percentile</Pill>}>
      <div className="fs-vitals">
        <div className="cards">
          {cards.map(([m, v, t]) => (
            <div key={m} className={t}>
              <span>{m}</span>
              <b className="num">{v}</b>
              <i><em style={{ width: t === 'ok' ? '82%' : '58%' }} /></i>
            </div>
          ))}
        </div>
        <div className="rows">
          {pages.map(([p, l, i, c]) => (
            <div key={p}>
              <span className="num">{p}</span>
              <span className={`num ${tone('LCP', l)}`}>{l}</span>
              <span className={`num ${tone('INP', i)}`}>{i}</span>
              <span className={`num ${tone('CLS', c)}`}>{c}</span>
            </div>
          ))}
        </div>
      </div>
    </Frame>
  )
}

export function ProfilesShot() {
  // [depth, left %, width %, name, colour index]
  const frames: [number, number, number, string, number][] = [
    [0, 0, 100, 'all', -1],
    [1, 0, 86, 'net/http.(*conn).serve', 0],
    [1, 86, 14, 'runtime.gcBgMarkWorker', 4],
    [2, 0, 86, 'main.checkoutHandler', 1],
    [2, 86, 14, 'runtime.mallocgc', 4],
    [3, 0, 54, 'main.priceCart', 1],
    [3, 54, 24, 'crypto/sha256.block', 3],
    [3, 78, 8, 'sql.QueryContext', 2],
    [4, 0, 38, 'main.applyDiscounts', 1],
    [4, 38, 12, 'json.Marshal', 6],
    [4, 50, 4, '', 4],
  ]
  const fns: [string, string, string][] = [['main.applyDiscounts', '4.20 s', '38.5%'], ['crypto/sha256.block', '2.60 s', '23.9%'], ['runtime.mallocgc', '1.90 s', '17.4%']]
  return (
    <Frame crumb={['Observe', 'Profiles']} right={<Pill>cpu</Pill>}>
      <div className="fs-flame" aria-hidden="true">
        {frames.map(([d, x, w, name, c]) => (
          <span key={`${d}${x}`} style={{ top: d * 20, left: `${x}%`, width: `${w}%`, background: c < 0 ? '#3a3a44' : `color-mix(in oklab, ${S[c]} 38%, #16161c)` }}>{name}</span>
        ))}
      </div>
      <div className="fs-fns">
        {fns.map(([n, t, p]) => (
          <div key={n}>
            <span className="num">{n}</span>
            <span className="num">{t}</span>
            <span className="num dim">{p}</span>
          </div>
        ))}
      </div>
    </Frame>
  )
}

/** Rows of state: a dot, a name, its state and a note, as the alerts list draws them. */
function StateRows({ rows }: { rows: [string, string, string, string][] }) {
  return (
    <div className="fs-alerts">
      {rows.map(([name, state, tone, note]) => (
        <div key={name}>
          <i className={tone} />
          <span className="n">{name}</span>
          <span className={`s ${tone}`}>{state}</span>
          <span className="to">{note}</span>
        </div>
      ))}
    </div>
  )
}

export function UptimeShot() {
  return (
    <Frame crumb={['Monitor', 'Uptime']} right={<Pill tone="err">1 down</Pill>}>
      <StateRows
        rows={[
          ['Checkout API · 3 places', 'up', 'ok', 'GET 2xx · 184 ms'],
          ['Sign-in journey', 'up', 'ok', 'browser · LCP 1.4 s'],
          ['Nightly backup', 'late', 'err', 'heartbeat · no ping since 02:00'],
          ['orders-db:5432', 'up', 'ok', 'TCP port · 3 ms'],
          ['MX example.com', 'up', 'ok', 'DNS'],
        ]}
      />
    </Frame>
  )
}

export function IncidentShot() {
  return (
    <Frame crumb={['Monitor', 'Incidents']} right={<Pill tone="warn">acknowledged</Pill>}>
      <StateRows
        rows={[
          ['09:12 p95 latency on payments fired', 'firing', 'err', 'Slack #oncall'],
          ['09:14 told the person on call', 'paged', 'warn', 'ops rotation'],
          ['09:16 Dana: on it', 'ack', 'ok', 'escalation stopped'],
          ['09:05 deploy payments v2.14.0', 'deploy', 'warn', '7 min before'],
          ['09:41 resolved', 'ok', 'ok', 'review drafted'],
        ]}
      />
    </Frame>
  )
}

export function DeploysShot() {
  return (
    <Frame crumb={['Systems', 'Deployments']} right={<Pill tone="err">1 worse</Pill>}>
      <StateRows
        rows={[
          ['payments v2.14.0', 'worse', 'err', 'p95 +38% in its first 30 min'],
          ['search v1.9.2', 'better', 'ok', 'errors −0.4 pts'],
          ['checkout v3.2.1', 'no change', 'ok', 'errors and p95 as before'],
          ['web v5.0.0', 'watching', 'warn', '12 of 30 min'],
        ]}
      />
    </Frame>
  )
}
