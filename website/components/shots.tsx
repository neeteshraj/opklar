// A window for each feature. The same invented systems as on the home page, on the same day, and the numbers agree.
import type { Light } from './breaks'
import { Icon, Lights } from './mac'
import { ServiceMap } from './widgets'

type Node = React.ReactNode

/** The window. A picture of the console: who cannot see it hears what it says, not every number in it. */
function Shot({ title, says, right, light, children }: { title: string; says: string; right?: Node; light?: Light; children: Node }) {
  return (
    <div className="win shot" role="img" aria-label={`An example. ${says}`}>
      <div className="bar"><Lights /><b>{title}</b><span>{light && <i className={`lamp ${light}`} />}{right}</span></div>
      <div className="in">{children}</div>
    </div>
  )
}

/** Rows of cells under a head. `cols` is the grid, the last `right` cells stand to the right, and `few` cells stay in a narrow window. */
function Table({ cols, head, rows, right = 0, few }: { cols: string; head: string[]; rows: Node[][]; right?: number; few?: number[] }) {
  const cell = (c: Node, i: number) => <span key={i} className={`${i >= head.length - right ? 'end' : ''}${few && !few.includes(i) ? ' wide' : ''}`}>{c}</span>
  return (
    <div className="cells" style={{ '--cols': cols, '--few': few && `minmax(0, 1fr)${' auto'.repeat(few.length - 1)}` } as React.CSSProperties}>
      <div className="head">{head.map(cell)}</div>
      {rows.map((r, i) => <div key={i}>{r.map(cell)}</div>)}
    </div>
  )
}

const Lamp = ({ light = 'green', children }: { light?: Light; children: Node }) => <span className="named"><i className={`lamp ${light}`} /><b>{children}</b></span>
const Bad = ({ children }: { children: Node }) => <b className="bad">{children}</b>
const Warn = ({ children }: { children: Node }) => <b className="warn">{children}</b>

/** Numbers that waver the same way every time the page is built. */
function waver(n: number, seed: number, f: (i: number) => number, noise = 0.12) {
  let s = seed
  return Array.from({ length: n }, (_, i) => f(i) * (1 + ((s = (s * 48271) % 2147483647) / 2147483647 - 0.5) * 2 * noise))
}
const path = (v: number[], max: number, w = 100, h = 100) => v.map((y, i) => `${i ? 'L' : 'M'}${((i / (v.length - 1)) * w).toFixed(1)} ${(h - (y / max) * h).toFixed(1)}`).join('')
const Spark = ({ seed }: { seed: number }) => <svg className="spark" viewBox="0 0 100 100" preserveAspectRatio="none"><path d={path(waver(26, seed, () => 1), 1.4)} /></svg>

export const Services = () => (
  <Shot title="Services" right="Last hour" says="Six services in the last hour. search is slow at 2.41 s, images fails 3.1% of its requests, the other four are well.">
    <Table
      cols="1.5fr 1.2fr .9fr .8fr .8fr .7fr" right={4} few={[0, 3, 4]}
      head={['Service', 'Requests', 'Rate', 'Errors', 'p95', 'Apdex']}
      rows={[
        [<Lamp key="n" light="red">search</Lamp>, <Spark key="s" seed={11} />, '234/min', '0%', <Bad key="p">2.41 s</Bad>, <Bad key="a">0.57</Bad>],
        [<Lamp key="n" light="amber">images</Lamp>, <Spark key="s" seed={23} />, '96/min', <Warn key="e">3.1%</Warn>, '640 ms', '0.93'],
        [<Lamp key="n">checkout</Lamp>, <Spark key="s" seed={37} />, '31/min', '0.1%', '640 ms', '0.98'],
        [<Lamp key="n">payment</Lamp>, <Spark key="s" seed={41} />, '9.4/min', '0.2%', '612 ms', '0.99'],
        [<Lamp key="n">auth</Lamp>, <Spark key="s" seed={59} />, '188/min', '0%', '31 ms', '1.00'],
        [<Lamp key="n">mail</Lamp>, <Spark key="s" seed={67} />, '12/min', '0%', '82 ms', '1.00'],
      ]}
    />
  </Shot>
)

export function Trace() {
  // [service, what it did, depth, start ms, length ms, look]
  const spans: [string, string, number, number, number, string][] = [
    ['gateway', 'GET /search', 0, 0, 2410, ''],
    ['search', 'find trains', 1, 5, 2398, ''],
    ['timetable-db', 'SELECT trains', 2, 9, 18, ''],
    ['timetable-db', 'SELECT stops, 212 times', 2, 29, 2262, 'bad comb'],
    ['search', 'sort and render', 2, 2296, 104, ''],
  ]
  return (
    <Shot title="GET /search" light="red" right="2.41 s" says="A request that took 2.41 s. 2.26 s of it went into one database query that ran 212 times.">
      <div className="spans">
        {spans.map(([service, name, depth, start, ms, look]) => (
          <div key={name} className={look}>
            <span style={{ paddingLeft: depth * 16 }}><b>{service}</b> {name}</span>
            <span className="lane"><i style={{ left: `${start / 24.1}%`, width: `${Math.max(0.7, ms / 24.1)}%` }} /></span>
            <span className="end">{ms.toLocaleString('en-US')} ms</span>
          </div>
        ))}
      </div>
      <div className="share"><i className="red" style={{ flex: 2280 }} /><i style={{ flex: 118 }} /><i className="pale" style={{ flex: 40 }} /></div>
      <p className="keys"><span><i className="lamp red" /><b>timetable-db</b> 2.28 s</span><span><i className="lamp ink" /><b>search</b> 118 ms</span><span><i className="lamp grey" /><b>gateway</b> 12 ms</span></p>
    </Shot>
  )
}

export function Logs() {
  const rows: [string, number, string, Node, string][] = [
    ['48,750', 97.5, 'debug', <>session <u>n</u> checked for user <u>hex</u> in <u>n</u> ms</>, 'auth'],
    ['1,102', 2.2, 'info', <>request served in <u>n</u> ms</>, 'gateway'],
    ['139', 0.3, 'info', <>found <u>n</u> trains</>, 'search'],
    ['6', 0, 'info', <>receipt sent for order <u>n</u></>, 'mail'],
    ['3', 0, 'warn', <>picture resized in <u>n</u> ms, slower than usual</>, 'images'],
  ]
  return (
    <Shot title="Logs" right="The latest 50,000 lines" says="The latest 50,000 log lines as five patterns. One debug line from auth is 48,750 of them.">
      <Table
        cols="1fr 5em 5em 5em 7em" right={1} few={[0, 4]}
        head={['Pattern', 'Level', 'Service', 'Lines', 'Share']}
        rows={rows.map(([n, share, level, text, service]) => [
          <code key="t">{text}</code>,
          <span key="l" className={`level ${level}`}>{level}</span>,
          service,
          <b key="n">{n}</b>,
          <span key="s" className="meter"><i style={{ width: `${Math.max(2, share)}%` }} /></span>,
        ])}
      />
    </Shot>
  )
}

export function Metrics() {
  const lines: [string, string, number[]][] = [
    ['/search', '2.41 s', waver(60, 7, (i) => (i < 34 ? 96 : 2380), 0.05)],
    ['/checkout', '640 ms', waver(60, 19, () => 640, 0.06)],
    ['/stations/:id', '58 ms', waver(60, 31, () => 58, 0.1)],
  ]
  return (
    <Shot title="http.server.request.duration" right="p95" says="Response times of three routes. /search jumps from 96 ms to 2.41 s, the other two stay level.">
      <svg className="graph" viewBox="0 0 100 100" preserveAspectRatio="none">
        {[25, 50, 75].map((y) => <path key={y} className="rule" d={`M0 ${y}H100`} />)}
        {lines.map(([n, , v], i) => <path key={n} className={['red', 'ink', 'grey'][i]} d={path(v, 2800)} />)}
      </svg>
      <p className="keys">{lines.map(([n, v], i) => <span key={n}><i className={`lamp ${['red', 'ink', 'grey'][i]}`} /><b>{n}</b> {v}</span>)}</p>
    </Shot>
  )
}

export const Exceptions = () => (
  <Shot title="BankTimeout" light="red" right="New in 1.5.0" says="The error BankTimeout, new in payment 1.5.0 and seen by 163 people, with the line that threw it: src/bank.ts, line 41.">
    <p className="say">The bank did not answer within 400 ms</p>
    <p className="keys"><span><b>163</b> people saw it</span><span>first at <b>09:46</b></span><span>last at <b>10:05</b></span><span>started in <b>payment</b></span></p>
    <pre className="source">
      <span className="file">src/bank.ts</span>
      <span><i>40</i>{'async function authorize(order) {'}</span>
      <span className="hit"><i>41</i>{'  return post(order, { timeout: 400 })'}</span>
      <span><i>42</i>{'}'}</span>
    </pre>
  </Shot>
)

export function Profiles() {
  // [depth, left %, width %, name, look]
  const frames: [number, number, number, string, string][] = [
    [0, 0, 100, 'images, 512 MB', ''],
    [1, 0, 92, 'http.serve', ''], [1, 92, 8, 'runtime', 'pale'],
    [2, 0, 90, 'handle', ''],
    [3, 0, 71, 'resize', 'red'], [3, 71, 12, 'decode', 'pale'], [3, 83, 7, 'write', 'pale'],
    [4, 0, 66, 'finished.push', 'red'],
  ]
  const top: [string, string, string][] = [['resize', '364 MB', '71%'], ['decode', '61 MB', '12%'], ['runtime', '41 MB', '8%']]
  return (
    <Shot title="images" right="Memory in use" says="The memory of the images service as a flame graph. The function resize holds 71% of 512 MB.">
      <div className="flame">{frames.map(([d, x, w, name, look]) => <span key={name} className={look} style={{ top: d * 33, left: `${x}%`, width: `${w}%` }}>{name}</span>)}</div>
      <Table cols="1fr 6em 4em" right={2} head={['Function', 'Holds', 'Share']} rows={top.map(([n, mb, share], i) => [<b key="n">{n}</b>, i ? mb : <Bad key="b">{mb}</Bad>, share])} />
    </Shot>
  )
}

export function Llm() {
  // Millions of tokens in each hour, sent and answered.
  const hours = waver(24, 97, (i) => (i < 2 ? 1.45 : 6.1), 0.05)
  return (
    <Shot title="LLM calls" right="Last 24 hours" says="LLM calls in 24 hours: 137 million tokens for $316.38, 192% more than the day before for as many calls.">
      <div className="stats">
        <span>Tokens<b>137 M</b>132 M of them sent</span>
        <span>Cost<b>$316.38</b><Bad>192% more</Bad></span>
        <span>Calls<b>12,400</b>as many as the day before</span>
        <span>Failed<b>0.9%</b>112 calls</span>
      </div>
      <div className="columns">{hours.map((h, i) => <i key={i} className={i < 2 ? undefined : 'amber'} style={{ height: `${h * 14.6}%` }} />)}</div>
    </Shot>
  )
}

export const Map = () => (
  <Shot title="Service map" light="red" right="search is slow" says="Which service calls which. search and the database it waits for are marked red.">
    <ServiceMap />
  </Shot>
)

export function Kubernetes() {
  const nodes: [string, number, number, number][] = [['node-a', 62, 71, 17], ['node-b', 48, 55, 15], ['node-c', 57, 64, 16]]
  return (
    <Shot title="Kubernetes" light="red" right="1 pod restarting" says="Three nodes with their CPU, memory and pods. One images pod uses 497 of its 512 MB and has restarted 7 times.">
      <div className="nodes">
        {nodes.map(([n, cpu, mem, pods]) => (
          <div key={n}>
            <b>{n}</b>
            <p>CPU<span className="meter"><i style={{ width: `${cpu}%` }} /></span>{cpu}%</p>
            <p>Memory<span className="meter"><i style={{ width: `${mem}%` }} /></span>{mem}%</p>
            <span className="podset">{Array.from({ length: pods }, (_, i) => <i key={i} className={n === 'node-b' && i === 9 ? 'red' : undefined} />)}</span>
          </div>
        ))}
      </div>
      <Table
        cols="1.4fr 1fr 1fr 1fr" right={3} few={[0, 1, 3]} head={['Pod', 'Memory', 'Limit', 'Restarts']}
        rows={[
          [<Lamp key="n" light="red">images-7c9f4</Lamp>, '497 MB', '512 MB', <Bad key="r">7</Bad>],
          [<Lamp key="n">search-5d1b8</Lamp>, '208 MB', '512 MB', '0'],
        ]}
      />
    </Shot>
  )
}

export const Datastores = () => (
  <Shot title="Datastores" right="Last hour" says="Calls to databases and outside APIs. timetable-db answers 21,800 queries a minute on stops, far more than any other.">
    <Table
      cols="1.4fr .8fr 1fr 1.1fr .8fr .7fr" right={3} few={[0, 2, 3]} head={['Target', 'Operation', 'On', 'Calls', 'p95', 'Failed']}
      rows={[
        [<Lamp key="n" light="red">timetable-db</Lamp>, 'SELECT', 'stops', <Bad key="c">21,800/min</Bad>, '10.7 ms', '0%'],
        [<Lamp key="n">timetable-db</Lamp>, 'SELECT', 'trains', '234/min', '18 ms', '0%'],
        [<Lamp key="n">orders-db</Lamp>, 'INSERT', 'orders', '9.4/min', '4.2 ms', '0%'],
        [<Lamp key="n">redis</Lamp>, 'GET', 'sessions', '1,880/min', '0.4 ms', '0%'],
        [<Lamp key="n">bank.example</Lamp>, 'POST', '/authorize', '9.4/min', '612 ms', '0.2%'],
      ]}
    />
  </Shot>
)

export const Deployments = () => (
  <Shot title="Deployments" light="red" right="2 of 6 worse" says="Six releases compared with what ran before them: two are worse, one is better, one is the same, and two are still being watched.">
    <Table
      cols="1.3fr .9fr 1.2fr 1.4fr .6fr" right={1} few={[0, 1, 4]} head={['Version', '', 'Errors', 'p95', 'Out at']}
      rows={[
        [<Lamp key="n" light="amber">mail 2.2.0</Lamp>, 'watching', '0% to 0%', '84 to 82 ms', '14:16'],
        [<Lamp key="n" light="amber">search 3.2.0</Lamp>, 'watching', '0% to 0%', <span key="p">96 ms to <Bad>2.41 s</Bad></span>, '14:02'],
        [<Lamp key="n" light="red">images 2.1.0</Lamp>, 'worse', <span key="e">0% to <Bad>3.1%</Bad></span>, '210 to 640 ms', '12:52'],
        [<Lamp key="n">web 5.0.0</Lamp>, 'better', '0.2% to 0.1%', '420 to 310 ms', '12:10'],
        [<Lamp key="n">auth 1.9.0</Lamp>, 'same', '0% to 0%', '31 to 31 ms', '11:30'],
        [<Lamp key="n" light="red">payment 1.5.0</Lamp>, 'worse', <span key="e">0.2% to <Bad>58%</Bad></span>, '612 to 812 ms', '09:46'],
      ]}
    />
  </Shot>
)

export function Dashboards() {
  const bars = waver(15, 13, (i) => [4, 3, 2, 2, 5, 14, 38, 62, 58, 49, 66, 71, 74, 70, 33][i]!, 0.03)
  const stations: [string, number][] = [['Oslo S', 92], ['Bergen', 71], ['Trondheim S', 54], ['Stavanger', 38]]
  return (
    <Shot title="Trains today" light="green" right="Live" says="A dashboard of today: 110,515 searches, 4,439 payments, the payments by the hour, and the stations searched most.">
      <div className="tiles">
        <span>Searches<b>110,515</b></span>
        <span>Payments<b>4,439</b></span>
        <span>Visits without an error<b>98.6%</b></span>
        <div className="two">Payments, by the hour<div className="columns">{bars.map((h, i) => <i key={i} className={i === 9 ? 'red' : undefined} style={{ height: `${h * 1.25}%` }} />)}</div></div>
        <div>Searched most<ul>{stations.map(([n, w]) => <li key={n}>{n}<i style={{ width: `${w}%` }} /></li>)}</ul></div>
      </div>
    </Shot>
  )
}

export const Alerts = () => (
  <Shot title="Alerts" light="red" right="2 firing" says="Five alert rules, how each one stands and who it tells. Two are firing and one is silenced.">
    <Table
      cols="1.9fr .9fr 1fr" right={1} few={[0, 1]} head={['Rule', '', 'Tells']}
      rows={[
        [<Lamp key="n" light="red">GET /search p95 above 1.5 s</Lamp>, 'for 24 minutes', 'Jonas, Slack'],
        [<Lamp key="n" light="red">A pod has restarted 3 times</Lamp>, 'for 59 minutes', 'Slack'],
        [<Lamp key="n">Failed payments above 5 a minute</Lamp>, 'last at 09:48', 'Jonas, PagerDuty'],
        [<Lamp key="n">A new exception in checkout</Lamp>, 'quiet', 'email'],
        [<Lamp key="n" light="amber">Disk of db-1 above 90%</Lamp>, 'silenced until 16:00', 'Teams'],
      ]}
    />
  </Shot>
)

export function Incidents() {
  const steps: [string, string, Node][] = [
    ['09:46', 'rocket-launch', <><b>payment 1.5.0</b> went out</>],
    ['09:48', 'siren', <><b>Failed payments above 5 a minute</b> began to fire</>],
    ['09:48', 'bell-ringing', <><b>Jonas</b>, on call, was paged</>],
    ['09:50', 'check', <>Jonas said: <b>I am on it</b></>],
    ['10:05', 'rocket-launch', <>back to <b>payment 1.4.2</b>, and payments work again</>],
    ['10:06', 'text-align-left', <>the review is drafted, with <b>163 people</b> affected and their replays</>],
  ]
  return (
    <Shot title="Payments are failing" light="green" right="Solved" says="An incident from 09:46 to 10:06: the release, the alert, Jonas being paged and answering, going back, and a drafted review.">
      <ol className="steps">{steps.map(([at, icon, text], i) => <li key={i}><time>{at}</time><Icon name={icon} /><span>{text}</span></li>)}</ol>
    </Shot>
  )
}

export function Uptime() {
  const places: [string, string, number][] = [['Oslo', '41 ms', -1], ['Frankfurt', '38 ms', -1], ['Virginia', '97 ms', -1], ['São Paulo', '168 ms', -1], ['Singapore', '62 ms', 44]]
  return (
    <Shot title="lomme.example" light="green" right="Up" says="lomme.example checked from five places. Only Singapore had failed checks, on one day.">
      <div className="places">
        {places.map(([n, ms, bad]) => <div key={n}><b>{n}</b><span className="strip">{Array.from({ length: 45 }, (_, i) => <i key={i} className={i === bad ? 'amber' : undefined} />)}</span><span className="end">{ms}</span></div>)}
      </div>
      <Table
        cols="1.2fr 1.6fr 1fr" right={1} few={[0, 2]} head={['Also checked', '', 'Last']}
        rows={[
          [<Lamp key="n">Buying a ticket</Lamp>, 'a journey in a real Chrome, 6 steps', '3.1 s'],
          [<Lamp key="n">Nightly backup</Lamp>, 'a job that has to report by 03:00', '03:31'],
          [<Lamp key="n">orders-db:5432</Lamp>, 'a port that has to answer', '3 ms'],
        ]}
      />
    </Shot>
  )
}

export function Slos() {
  const rows: [string, string, number, string, Light][] = [
    ['Search', '95% within 500 ms', 9, '8.7×', 'amber'],
    ['Checkout', '99.9% succeed', 62, '0.5×', 'green'],
    ['Mail', '99% within 1 s', 88, '0.4×', 'green'],
    ['Sign-in', '99.95% succeed', 97, '0.2×', 'green'],
  ]
  return (
    <Shot title="SLOs" light="amber" right="Search is at risk" says="Four promises and what is left of each error budget: Search 9%, Checkout 62%, Mail 88%, Sign-in 97%.">
      <Table
        cols="1fr 1.4fr 1.5fr 3.4em 1.2fr" right={2} few={[0, 1, 3]} head={['Promise', 'Over 30 days', 'Budget left', '', 'Burn, last hour']}
        rows={rows.map(([n, what, left, burn, light]) => [<Lamp key="n" light={light}>{n}</Lamp>, what, <span key="m" className="meter tall"><i className={light} style={{ width: `${left}%` }} /></span>, <b key="l">{left}%</b>, light === 'amber' ? <b key="b">{burn}</b> : burn])}
      />
    </Shot>
  )
}

export function Funnel() {
  const steps: [string, number, string][] = [['Searched', 100, '26,240'], ['Chose a train', 46, '12,070'], ['Began to pay', 21, '5,510'], ['Has a ticket', 14, '3,674']]
  const weeks = [100, 42, 31, 26, 22, 20]
  return (
    <Shot title="From a search to a ticket" right="Today" says="From 26,240 searches to 3,674 tickets, which is 14%, and how many people came back in each of five weeks.">
      <div className="funnel">{steps.map(([n, share, c]) => <div key={n}><b>{n}</b><span><i style={{ width: `${share}%` }} /></span><span className="end">{c}</span><span className="end">{share}%</span></div>)}</div>
      <div className="weeks"><b>Came back, weekly</b>{weeks.map((w, i) => <span key={i} style={{ background: `rgb(40 200 64 / ${0.12 + w / 130})` }}>{i ? `week ${i}` : 'first'}<b>{w}%</b></span>)}</div>
    </Shot>
  )
}

export function Replay() {
  const steps: [string, Node, string][] = [['0:00', 'Opened /checkout', ''], ['0:12', 'Chose 2 seats', ''], ['0:19', 'Pressed “Pay”', ''], ['0:20', 'POST /api/pay, 502', 'bad'], ['0:20', 'Saw “payment failed”', 'bad'], ['0:22', 'Pressed “Pay” 4 times in a second', 'bad']]
  return (
    <Shot title="Checkout, 09:51" light="red" right="1 rage click" says="A recording of a checkout. The payment fails, the visitor presses Pay 4 times in a second, and every step is listed beside it.">
      <div className="replay">
        <div className="stage">
          <div>
            <b>Oslo S to Bergen</b>
            <span>2 adults, seats 14 and 15</span>
            <span className="field">Card number<em>•••• •••• •••• ••••</em></span>
            <span className="pay">Pay</span>
            <span className="bad">payment failed</span>
            <svg className="pointer" viewBox="16 16 224 224"><use href="/icons.svg#cursor-fill" /></svg>
          </div>
        </div>
        <ol>{steps.map(([t, what, look], i) => <li key={i} className={look}><time>{t}</time>{what}</li>)}</ol>
      </div>
      <div className="scrub"><span><Icon name="pause-fill" /></span><i /><time>0:22 / 0:48</time></div>
    </Shot>
  )
}

export function Vitals() {
  const cards: [string, string, string, [number, number, number], Light][] = [
    ['LCP', '1.9 s', 'the page is there', [84, 11, 5], 'green'],
    ['INP', '240 ms', 'it answers a press', [68, 24, 8], 'amber'],
    ['CLS', '0.04', 'it stays in place', [91, 6, 3], 'green'],
  ]
  return (
    <Shot title="Web vitals" right="75th percentile" says="LCP at 1.9 s and CLS at 0.04 are good, INP at 240 ms needs work. /checkout is the slowest page.">
      <div className="vitals">
        {cards.map(([n, v, what, [a, b, c], light]) => (
          <div key={n}><Lamp light={light}>{n}</Lamp><strong>{v}</strong>{what}<span className="share"><i className="green" style={{ flex: a }} /><i className="amber" style={{ flex: b }} /><i className="red" style={{ flex: c }} /></span></div>
        ))}
      </div>
      <Table
        cols="1.6fr 1fr 1fr 1fr" right={3} head={['Page', 'LCP', 'INP', 'CLS']}
        rows={[
          [<b key="n">/</b>, '1.4 s', '120 ms', '0.02'],
          [<b key="n">/trains/:id</b>, '2.1 s', '180 ms', '0.05'],
          [<b key="n">/checkout</b>, '3.2 s', <Bad key="i">540 ms</Bad>, '0.18'],
        ]}
      />
    </Shot>
  )
}

export function Pipelines() {
  const rules = ['Read each line as JSON', 'Take level and message from “level” and “msg”', 'Hide email addresses', 'Drop debug lines from auth']
  return (
    <Shot title="Log pipelines" light="green" right="4 on, in this order" says="Four rules for logs, in order, with a line as it came, as it is stored, and one that is never stored.">
      <div className="pipe">
        <ol>{rules.map((r, i) => <li key={r}><b>{i + 1}</b>{r}</li>)}</ol>
        <div>
          <small>As it came</small>
          <code>{'{"level":"info","msg":"signed in ann@example.com"}'}</code>
          <small>As it is stored</small>
          <code className="now">info&nbsp; signed in [email]</code>
          <small>Never stored</small>
          <code className="gone">debug session 48112 checked for user 7c2f in 3 ms</code>
        </div>
      </div>
    </Shot>
  )
}

export const Stream = () => (
  <Shot title="Event stream" light="green" right="38 a second" says="Events arriving, 38 a second. 2 could not be stored and are kept for 30 days with the error.">
    <Table
      cols="5.4em 1.3fr 1fr 1.6fr" few={[1, 2]} head={['Time', 'Event', 'Person', '']}
      rows={[
        ['14:28:07', <b key="e">ticket_bought</b>, 'u_4182', 'from=Oslo S  to=Bergen'],
        ['14:28:07', <b key="e">search</b>, 'anon_9f1', 'to=Trondheim S'],
        ['14:28:06', <b key="e">page_view</b>, 'anon_77c', 'path=/timetable'],
        ['14:28:06', <b key="e">signed_up</b>, 'u_4183', 'via=email'],
      ]}
    />
    <p className="kept"><i className="lamp amber" /><span><b>2 could not be stored.</b> They are kept for 30 days, with the error and what was sent.</span></p>
  </Shot>
)
