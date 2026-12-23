import { Icon, Lights } from './mac'

// One failed payment: [service, what it did, depth, start ms, length ms, failed]
const SPANS: [string, string, number, number, number, boolean][] = [
  ['gateway', 'POST /api/pay', 0, 0, 812, false],
  ['checkout', 'confirm', 1, 2, 809, false],
  ['orders-db', 'SELECT carts', 2, 3, 4, false],
  ['payment', 'charge', 2, 8, 802, false],
  ['bank', 'authorize', 3, 9, 400, true],
  ['bank', 'authorize, again', 3, 409, 400, true],
]
const TOTAL = 812

/** A request, the log it left and the line of code behind it, in one window. */
export function Follow() {
  return (
    <div className="win follow">
      <div className="bar"><Lights /><b>POST /api/pay</b><span><i className="lamp red" />502 after {TOTAL} ms</span></div>
      <ol>
        {SPANS.map(([service, name, depth, start, ms, failed], i) => (
          <li key={i} className={failed ? 'bad' : undefined}>
            <span style={{ paddingLeft: depth * 14 }}><b>{service}</b> {name}</span>
            <span className="lane"><i style={{ left: `${(start / TOTAL) * 100}%`, width: `${Math.max(0.8, (ms / TOTAL) * 100)}%` }} /></span>
            <span className="ms">{ms} ms</span>
          </li>
        ))}
      </ol>
      <p className="log"><Icon name="text-align-left" /><b>payment</b> gave up on the bank after 400 ms, twice</p>
      <pre className="source">
        <span className="file">src/bank.ts</span>
        <span><i>40</i>{'async function authorize(order) {'}</span>
        <span className="hit"><i>41</i>{'  return post(order, { timeout: 400 })'}</span>
        <span><i>42</i>{'}'}</span>
      </pre>
    </div>
  )
}
