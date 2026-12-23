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
  chart: { name: string; value: string; was: string; unit: 'ms' | 'MB' | 'M' | '%' | ''; now: string; step: number; points: Point[]; from: number; to?: number; max: number; limit?: number; bars?: boolean; marks: [minute: number, label: string][] }
  evidence: { icon: string; text: string; from: string; href: string }[]
}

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
    chart: { name: 'GET /search, 95th percentile', value: '2.41 s', was: '96 ms', unit: 'ms', now: '14:28', step: 15, points: run(-60, 1, 0.05, (t) => (t < -26 ? 96 : 2380)), from: -26, max: 3000, marks: [[-26, 'search 3.2.0']] },
    evidence: [
      { icon: 'tree-structure', text: '2.28 s of it is spent waiting for the database.', from: 'Trace', href: '/features#traces' },
      { icon: 'database', text: 'SELECT stops runs 212 times for every SELECT trains.', from: 'Queries', href: '/features#datastores-and-external-calls' },
      { icon: 'rocket-launch', text: 'It started with search 3.2.0: 96 ms before it, 2.41 s since.', from: 'Deployment', href: '/features#deployments' },
    ],
  },
  {
    id: 'pod', title: 'A pod keeps restarting', short: '7 restarts in 96 minutes', at: '12:52', light: 'red', state: 'Restarting for 96 minutes',
    cause: 'images 2.1.0 keeps every picture it has resized, until its memory is full.',
    chart: { name: 'Memory of one images pod', value: '497 MB', was: '140 MB', unit: 'MB', now: '14:28', step: 30, points: run(-150, 1, 0.012, (t) => (t < -96 ? 140 : 120 + (392 * ((t + 96) % CYCLE)) / CYCLE)), from: -96, max: 600, limit: 512, marks: [[-96, 'images 2.1.0']] },
    evidence: [
      { icon: 'cube', text: 'Kubernetes stopped it seven times for going over 512 MB.', from: 'Kubernetes', href: '/features#kubernetes-and-hosts' },
      { icon: 'fire', text: 'resize() holds 71% of the memory, nearly all of it in finished.push().', from: 'Profile', href: '/features#profiles' },
      { icon: 'rocket-launch', text: 'It started with images 2.1.0. The one before stayed at 140 MB.', from: 'Deployment', href: '/features#deployments' },
    ],
  },
  {
    id: 'logs', title: 'Logs up 40 times', short: '84,000 lines a minute', at: '11:30', light: 'green', state: 'Solved in 24 minutes',
    cause: 'auth 1.9.0 went out with debug logging on. One line is 97.5% of everything.',
    chart: { name: 'Log lines stored a minute', value: '84,000', was: '2,100', unit: '', now: '12:28', step: 15, points: run(-86, 2, 0.05, (t) => (t < -58 || t >= -34 ? 2100 : 84000)), from: -58, to: -34, max: 100000, bars: true, marks: [[-58, 'auth 1.9.0'], [-34, 'dropped by a rule']] },
    evidence: [
      { icon: 'list-magnifying-glass', text: '48,750 of the latest 50,000 lines differ only in their ids and times.', from: 'Log patterns', href: '/features#logs' },
      { icon: 'text-align-left', text: 'Its first line says it: LOG_LEVEL=debug.', from: 'Logs', href: '/features#logs' },
      { icon: 'funnel-simple', text: 'A rule drops the line before it is stored. Nothing was redeployed.', from: 'Log pipeline', href: '/features#log-pipelines' },
    ],
  },
  {
    id: 'pay', title: 'Payments are failing', short: '163 people saw an error', at: '09:46', light: 'green', state: 'Solved in 19 minutes',
    cause: 'payment 1.5.0 gives the bank 400 ms to answer. The bank needs about 600.',
    chart: { name: 'Failed payments a minute', value: '9', was: '0', unit: '', now: '10:28', step: 15, points: run(-72, 1, 0.3, (t) => (t < -42 || t >= -23 ? 0.12 : 8.6)), from: -42, to: -23, max: 14, bars: true, marks: [[-42, 'payment 1.5.0'], [-23, 'back to 1.4.2']] },
    evidence: [
      { icon: 'monitor-play', text: 'They pressed Pay, waited, and saw “payment failed”.', from: 'Session replay', href: '/features#session-replay' },
      { icon: 'tree-structure', text: 'The call to the bank gave up twice, after 400 ms each time.', from: 'Trace', href: '/features#traces' },
      { icon: 'rocket-launch', text: 'It started with payment 1.5.0 and ended with going back to 1.4.2.', from: 'Deployment', href: '/features#deployments' },
    ],
  },
  {
    id: 'backup', title: 'No backup last night', short: 'Expected by 03:00', at: '03:00', light: 'green', state: 'Solved in 31 minutes',
    cause: 'The disk of db-1 was full at 02:41, in the middle of the backup.',
    chart: { name: 'Disk of db-1', value: '100%', was: '58%', unit: '%', now: '04:10', step: 60, points: run(-370, 3, 0.004, (t) => (t < -302 || t > -39 ? 58 : t < -89 ? 58 + (42 * (t + 302)) / 213 : 100)).map(([t, v]) => [t, Math.min(100, v!)]), from: -302, to: -39, max: 118, limit: 100, marks: [[-302, 'db-2 went away'], [-39, 'space freed']] },
    evidence: [
      { icon: 'heartbeat', text: 'The backup should have reported by 03:00. It did not, and Ida was paged.', from: 'Heartbeat', href: '/features#uptime-and-synthetics' },
      { icon: 'text-align-left', text: 'pg_dump: could not write to file: No space left on device.', from: 'Logs', href: '/features#logs' },
      { icon: 'hard-drives', text: '61 GB were kept for the replica, which had been gone since 23:08.', from: 'Metrics', href: '/features#metrics' },
    ],
  },
  {
    id: 'singapore', title: 'Down in Singapore', short: '4 of 5 places can open it', at: '00:00', light: 'green', state: 'Solved in 38 minutes',
    cause: 'The certificate on sg-1 ran out at midnight. The other four places had a new one.',
    chart: { name: 'Answer time, asked from Singapore', value: 'no answer', was: '62 ms', unit: 'ms', now: '01:10', step: 30, points: run(-130, 2, 0.09, (t) => (t < -70 || t >= -32 ? 62 : null)), from: -70, to: -32, max: 160, marks: [[-70, 'certificate ran out'], [-32, 'renewed']] },
    evidence: [
      { icon: 'globe-simple', text: 'Oslo, Frankfurt, Virginia and São Paulo could open it all along.', from: 'Uptime', href: '/features#uptime-and-synthetics' },
      { icon: 'text-align-left', text: 'Renewing it on sg-1 had failed every night since 1 December.', from: 'Logs', href: '/features#logs' },
      { icon: 'shield-check', text: 'A firewall change had closed port 80 on 30 November.', from: 'Logs', href: '/features#logs' },
    ],
  },
  {
    id: 'ai', title: 'The AI bill tripled', short: '$13.97 an hour, was $4.52', at: 'Yesterday', light: 'amber', state: 'Costs more since 16:10',
    cause: 'assistant 4.0 sends the whole conversation again with every question.',
    chart: { name: 'Tokens sent in an hour', value: '5.9 M', was: '1.2 M', unit: 'M', now: '14:10', step: 360, points: run(-36 * 60, 60, 0.05, (t) => (t < -22 * 60 ? 1.24 : 5.89)), from: -22 * 60, max: 8, bars: true, marks: [[-22 * 60, 'assistant 4.0']] },
    evidence: [
      { icon: 'sparkle', text: 'One question sends 11,400 tokens. 2,400 were enough before.', from: 'LLM calls', href: '/features#llm-calls' },
      { icon: 'chat-circle-text', text: 'The longest one: 46 messages, 31,048 tokens, to ask about a dog.', from: 'Trace', href: '/features#traces' },
      { icon: 'rocket-launch', text: 'It started with assistant 4.0. Its errors and its speed stayed the same.', from: 'Deployment', href: '/features#deployments' },
    ],
  },
]
