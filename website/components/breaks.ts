// Seven things that break, and what the product knows about each. Invented systems; the numbers agree with each other.

export type Point = [minute: number, value: number | null]
export type Light = 'red' | 'amber' | 'green'
export interface Break {
  id: string
  /** As it stands in the list. */
  title: string
  short: string
  at: string
  light: Light
  state: string
  cause: string
  chart: { name: string; value: string; was: string; unit: 'ms' | 'MB' | 'M' | '%' | ''; now: string; step: number; points: Point[]; from: number; to?: number; max: number; limit?: [value: number, name: string]; bars?: boolean; marks: [minute: number, label: string][] }
  proofs: { icon: string; from: string; href: string; text: string; picture: Picture }[]
}

/** What a piece of evidence looks like in the view it comes from. Widths and places are percentages. */
export type Picture =
  | { kind: 'spans'; rows: [name: string, bars: [from: number, width: number][], time: string, look?: 'bad' | 'comb'][] }
  | { kind: 'count'; count: string; line: string }
  | { kind: 'versus'; rows: [name: string, width: number, value: string][] }
  | { kind: 'pods'; all: number; bad: number }
  | { kind: 'flame'; rows: [name: string, width: number, bad?: boolean][] }
  | { kind: 'share'; line: string; all: number; other: number }
  | { kind: 'lines'; lines: [text: string, look?: 'bad' | 'gone' | 'pale'][] }
  | { kind: 'screen' }
  | { kind: 'nights'; good: number; label: string }
  | { kind: 'rise'; value: string; from: string; to: string }
  | { kind: 'places'; places: [name: string, answer: string, bad?: boolean][] }
  | { kind: 'talk'; before: number; last: string }
  | { kind: 'same'; rows: [name: string, before: string, after: string][] }

const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647
/** One value every `step` minutes up to now, wavering by `noise`, a share of the value. */
function run(from: number, step: number, noise: number, f: (t: number) => number | null): Point[] {
  const r = random(97), out: Point[] = []
  for (let t = from; t <= 0; t += step) {
    const v = f(t), k = 1 + (r() - 0.5) * 2 * noise
    out.push([t, v === null ? null : +(v * k).toFixed(2)])
  }
  return out
}

// Seven restarts by now, and the memory nearly full again.
const CYCLE = 96 / 7.96

export const BREAKS: Break[] = [
  {
    id: 'search', title: 'Search got slow', short: '2.41 s, was 96 ms', at: '14:02', light: 'red', state: 'Slow for 26 minutes',
    cause: 'search 3.2.0 asks the database 212 times for one page.',
    chart: { name: 'GET /search, 95th percentile', value: '2.41 s', was: '96 ms', unit: 'ms', now: '14:28', step: 15, points: run(-60, 1, 0.05, (t) => (t < -26 ? 96 : 2380)), from: -26, max: 3000, limit: [1500, 'alert above 1.5 s'], marks: [[-26, 'search 3.2.0']] },
    proofs: [
      {
        icon: 'tree-structure', from: 'Trace', href: '/features#traces', text: '2.28 s of the 2.41 s is spent waiting for the database.',
        picture: { kind: 'spans', rows: [['gateway', [[0, 100]], '2.41 s'], ['search', [[0.5, 99]], '2.40 s'], ['timetable-db', [[2, 94]], '2.28 s', 'comb']] },
      },
      {
        icon: 'database', from: 'Queries', href: '/features#datastores-and-external-calls', text: 'The same query, once for every train on the page.',
        picture: { kind: 'count', count: '212', line: 'SELECT * FROM stops WHERE train = ?' },
      },
      {
        icon: 'rocket-launch', from: 'Deployment', href: '/features#deployments', text: 'It started with search 3.2.0, in the same minute.',
        picture: { kind: 'versus', rows: [['3.1.4', 4, '96 ms'], ['3.2.0', 100, '2.41 s']] },
      },
    ],
  },
  {
    id: 'pod', title: 'A pod keeps restarting', short: '7 restarts in 96 minutes', at: '12:52', light: 'red', state: 'Restarting for 96 minutes',
    cause: 'images 2.1.0 keeps every picture it has resized, until its memory is full.',
    chart: { name: 'Memory of one images pod', value: '497 MB', was: '140 MB', unit: 'MB', now: '14:28', step: 30, points: run(-150, 1, 0.012, (t) => (t < -96 ? 140 : 120 + (392 * ((t + 96) % CYCLE)) / CYCLE)), from: -96, max: 600, limit: [512, 'limit 512 MB'], marks: [[-96, 'images 2.1.0']] },
    proofs: [
      {
        icon: 'cube', from: 'Kubernetes', href: '/features#kubernetes-and-hosts', text: 'One of its pods was stopped seven times for going over 512 MB.',
        picture: { kind: 'pods', all: 27, bad: 9 },
      },
      {
        icon: 'fire', from: 'Profile', href: '/features#profiles', text: 'resize() holds 71% of the memory, nearly all of it in finished.push().',
        picture: { kind: 'flame', rows: [['images', 100], ['handle', 90], ['resize', 71, true], ['finished.push', 66, true]] },
      },
      {
        icon: 'rocket-launch', from: 'Deployment', href: '/features#deployments', text: 'It started with images 2.1.0. The one before stayed at 140 MB.',
        picture: { kind: 'versus', rows: [['2.0.7', 27, '140 MB'], ['2.1.0', 100, '512 MB']] },
      },
    ],
  },
  {
    id: 'logs', title: 'Logs up 40 times', short: '84,000 lines a minute', at: '11:30', light: 'green', state: 'Solved in 24 minutes',
    cause: 'auth 1.9.0 went out with debug logging on. One line is 97.5% of everything.',
    chart: { name: 'Log lines stored a minute', value: '84,000', was: '2,100', unit: '', now: '12:28', step: 15, points: run(-86, 2, 0.05, (t) => (t < -58 || t >= -34 ? 2100 : 84000)), from: -58, to: -34, max: 100000, bars: true, marks: [[-58, 'auth 1.9.0'], [-34, 'dropped by a rule']] },
    proofs: [
      {
        icon: 'list-magnifying-glass', from: 'Log patterns', href: '/features#logs', text: '48,750 of the latest 50,000 lines say the same thing.',
        picture: { kind: 'share', line: 'session {n} checked in {n} ms', all: 40, other: 27 },
      },
      {
        icon: 'text-align-left', from: 'Logs', href: '/features#logs', text: 'It says so itself when it starts: LOG_LEVEL=debug.',
        picture: { kind: 'lines', lines: [['11:30:02 auth 1.9.0 starting'], ['11:30:02 LOG_LEVEL=debug', 'bad'], ['11:30:03 session 48112 checked', 'pale'], ['11:30:03 session 48113 checked', 'pale']] },
      },
      {
        icon: 'funnel-simple', from: 'Log pipeline', href: '/features#log-pipelines', text: 'A rule drops the line before it is stored. Nothing was redeployed.',
        picture: { kind: 'lines', lines: [['debug session 48112 checked', 'gone'], ['debug session 48113 checked', 'gone'], ['info  signed in with a passkey'], ['debug session 48114 checked', 'gone']] },
      },
    ],
  },
  {
    id: 'pay', title: 'Payments are failing', short: '163 people saw an error', at: '09:46', light: 'green', state: 'Solved in 19 minutes',
    cause: 'payment 1.5.0 gives the bank 400 ms to answer. The bank needs about 600.',
    chart: { name: 'Failed payments a minute', value: '9', was: '0', unit: '', now: '10:28', step: 15, points: run(-72, 1, 0.3, (t) => (t < -42 || t >= -23 ? 0 : 8.6)), from: -42, to: -23, max: 14, limit: [5, 'alert above 5'], bars: true, marks: [[-42, 'payment 1.5.0'], [-23, 'back to 1.4.2']] },
    proofs: [
      {
        icon: 'monitor-play', from: 'Session replay', href: '/features#session-replay', text: '163 people pressed Pay and were told that it failed.',
        picture: { kind: 'screen' },
      },
      {
        icon: 'tree-structure', from: 'Trace', href: '/features#traces', text: 'The call to the bank gave up twice, after 400 ms each time.',
        picture: { kind: 'spans', rows: [['checkout', [[0, 100]], '838 ms'], ['payment', [[2, 97]], '812 ms'], ['bank', [[3, 47], [52, 47]], '2 × 400 ms', 'bad']] },
      },
      {
        icon: 'bug', from: 'Exception', href: '/features#exceptions', text: 'BankTimeout is new in payment 1.5.0. It comes from src/bank.ts, line 41.',
        picture: { kind: 'lines', lines: [['BankTimeout after 400 ms', 'bad'], ['  at authorize (bank.ts:41)', 'pale'], ['  at pay (payment.ts:88)', 'pale']] },
      },
    ],
  },
  {
    id: 'backup', title: 'No backup last night', short: 'Expected by 03:00', at: '03:00', light: 'green', state: 'Solved in 31 minutes',
    cause: 'The disk of db-1 was full at 02:41, in the middle of the backup.',
    chart: { name: 'Disk of db-1', value: '100%', was: '58%', unit: '%', now: '04:10', step: 60, points: run(-370, 3, 0.004, (t) => (t < -302 || t > -39 ? 58 : t < -89 ? 58 + (42 * (t + 302)) / 213 : 100)).map(([t, v]) => [t, Math.min(100, v!)]), from: -302, to: -39, max: 118, limit: [100, 'full'], marks: [[-302, 'db-2 went away'], [-39, 'space freed']] },
    proofs: [
      {
        icon: 'heartbeat', from: 'Heartbeat', href: '/features#uptime-and-synthetics', text: 'It should have reported by 03:00. It did not, and Ida was paged.',
        picture: { kind: 'nights', good: 13, label: 'Every night at 02:00' },
      },
      {
        icon: 'text-align-left', from: 'Logs', href: '/features#logs', text: 'No space left on device, it says, in the middle of the orders.',
        picture: { kind: 'lines', lines: [['02:00:01 pg_dump: dumping orders', 'pale'], ['02:41:17 pg_dump: could not write'], ['No space left on device', 'bad']] },
      },
      {
        icon: 'hard-drives', from: 'Metrics', href: '/features#metrics', text: 'db-1 kept 61 GB for a replica that had been gone since 23:08.',
        picture: { kind: 'rise', value: '61 GB', from: '23:08', to: '02:41' },
      },
    ],
  },
  {
    id: 'singapore', title: 'Down in Singapore', short: '4 of 5 places can open it', at: '00:00', light: 'green', state: 'Solved in 38 minutes',
    cause: 'The certificate on sg-1 ran out at midnight. The other four places had a new one.',
    chart: { name: 'Answer time, asked from Singapore', value: 'no answer', was: '62 ms', unit: 'ms', now: '01:10', step: 30, points: run(-130, 2, 0.09, (t) => (t < -70 || t >= -32 ? 62 : null)), from: -70, to: -32, max: 160, marks: [[-70, 'certificate ran out'], [-32, 'renewed']] },
    proofs: [
      {
        icon: 'globe-simple', from: 'Uptime', href: '/features#uptime-and-synthetics', text: 'Oslo, Frankfurt, Virginia and São Paulo could open it all along.',
        picture: { kind: 'places', places: [['Oslo', '41 ms'], ['Frankfurt', '38 ms'], ['Virginia', '97 ms'], ['São Paulo', '168 ms'], ['Singapore', 'no answer', true]] },
      },
      {
        icon: 'text-align-left', from: 'Logs', href: '/features#logs', text: 'Renewing it had failed every night since 1 December, 22 times.',
        picture: { kind: 'count', count: '22', line: 'renew sg-1: port 80 did not answer' },
      },
      {
        icon: 'text-align-left', from: 'Logs', href: '/features#logs', text: 'Port 80 had been closed on sg-1 the day before, 30 November.',
        picture: { kind: 'lines', lines: [['30 Nov 16:20 firewall on sg-1', 'pale'], ['30 Nov 16:20 closed port 80', 'bad'], ['30 Nov 16:21 rules saved', 'pale']] },
      },
    ],
  },
  {
    id: 'ai', title: 'The AI bill tripled', short: '$13.97 an hour, was $4.52', at: 'Yesterday', light: 'amber', state: 'Costs more since 16:10',
    cause: 'assistant 4.0 sends the whole conversation again with every question.',
    chart: { name: 'Tokens sent in an hour', value: '5.9 M', was: '1.2 M', unit: 'M', now: '14:10', step: 360, points: run(-36 * 60, 60, 0.05, (t) => (t < -22 * 60 ? 1.24 : 5.89)), from: -22 * 60, max: 8, bars: true, marks: [[-22 * 60, 'assistant 4.0']] },
    proofs: [
      {
        icon: 'sparkle', from: 'LLM calls', href: '/features#llm-calls', text: '11,400 tokens go out with one question. 2,400 were enough before.',
        picture: { kind: 'versus', rows: [['3.9', 21, '2,400'], ['4.0', 100, '11,400']] },
      },
      {
        icon: 'chat-circle-text', from: 'Trace', href: '/features#traces', text: 'The longest one sent 31,048 tokens, to ask about a dog.',
        picture: { kind: 'talk', before: 45, last: 'Can my dog come on the train?' },
      },
      {
        icon: 'rocket-launch', from: 'Deployment', href: '/features#deployments', text: 'It started with assistant 4.0. Nothing else about it changed.',
        picture: { kind: 'same', rows: [['Errors', '0.9%', '0.9%'], ['p95', '3.1 s', '3.1 s'], ['Tokens an hour', '1.2 M', '5.9 M']] },
      },
    ],
  },
]
