// Metrics in plain words: where one comes from, what it is counted in, and which line of many went up.
import type { AlertRule, MetricInfo, MetricPanelQuery } from '../lib/api.ts'
import { isNum } from '../lib/format.ts'
import { metricArea } from '../lib/protocol.ts'
import { isWhole, stepsOf } from '../lib/time.ts'

// What the collector reads from brokers and databases itself, which the conventions have no names for.
const RECEIVERS: [RegExp, string][] = [[/^(kafka|rabbitmq)\./, 'Messaging'], [/^(postgresql|mysql)\./, 'Database']]
/** What this project counts itself: a name none of the conventions knows. */
export const OWN = 'Your own'
/** The order in which one looks for them: what people made first, then from the request down to the machine. */
export const AREAS = [OWN, 'HTTP', 'RPC and gRPC', 'Messaging', 'Database', 'Runtime', 'Container', 'Kubernetes', 'Host', 'Serverless']
export function areaOf(metric: string) {
  // Prometheus writes go_goroutines for go.goroutines.
  const name = metric.includes('.') ? metric : metric.replace('_', '.')
  return (metricArea(name) ?? RECEIVERS.find(([re]) => re.test(name))?.[1] ?? OWN).replace(' · ', ' and ')
}

/** A metric's present name: rules, panels and links from when Opklar was called Oriel name its own metrics oriel.… */
export const nameNow = (metric = '') => metric.replace(/^oriel\./, 'opklar.')

/** The attribute that says who reports a metric: the machine it is about, or the service that measured it. */
export const reporterOf = (metric: string) => ({ Kubernetes: 'k8s.node.name', Container: 'k8s.node.name', Host: 'host.name' })[areaOf(metric)] ?? 'service'

/** Every sender reports at least every few minutes: after a quarter of an hour without a word a metric is silent. */
export const isSilent = (m: MetricInfo) => Date.now() - Date.parse(m.last_seen) > 15 * 60_000
/** A rule that watches a metric. */
export type MetricRule = AlertRule & { query: MetricPanelQuery }
export const isFiring = (r: AlertRule) => r.state?.state === 'firing'
export const toneOf = (r: AlertRule) => (r.severity === 'warning' || r.severity === 'info' ? 'amber' : 'red')

const UNITS: Record<string, string> = {
  '1': 'percent', '%': 'percent', s: 'seconds', ms: 'milliseconds', us: 'microseconds', ns: 'nanoseconds', min: 'minutes', h: 'hours', d: 'days',
  By: 'bytes', KiBy: 'kilobytes', kBy: 'kilobytes', MiBy: 'megabytes', MBy: 'megabytes', GiBy: 'gigabytes', GBy: 'gigabytes', bit: 'bits', Cel: 'degrees Celsius', Hz: 'hertz', '{cpu}': 'CPU cores',
}
const several = (one: string) => (/(s|x|ch|sh)$/.test(one) ? `${one}es` : /[^aeiou]y$/.test(one) ? `${one.slice(0, -1)}ies` : `${one}s`)
/** A unit as OpenTelemetry writes it (UCUM), in words: "By" bytes, "{payment}" payments, "By/s" bytes per second. */
export function unitInWords(unit: string): string {
  const [what = '', per] = unit.split('/')
  const word = UNITS[what] ?? what.replace(/^\{(.+)\}$/, (_, one: string) => several(one))
  return per ? `${word} per ${UNITS[per]?.replace(/s$/, '') ?? per}` : word
}

/** How the values of many moments and senders become one, and what that says. */
export const AGGREGATIONS: Record<string, { label: string; hint?: string }> = {
  avg: { label: 'Average' },
  sum: { label: 'Sum', hint: 'of all that report it' },
  min: { label: 'Lowest' },
  max: { label: 'Highest' },
  rate: { label: 'Rate', hint: 'how many a second' },
  increase: { label: 'Count', hint: 'how many in each step' },
  p50: { label: 'p50', hint: 'half were lower' },
  p90: { label: 'p90', hint: '1 in 10 was higher' },
  p95: { label: 'p95', hint: '1 in 20 was higher' },
  p99: { label: 'p99', hint: '1 in 100 was higher' },
}

/** One small line for all who report a metric: what they make together, or the mean of them where adding up says nothing. A step that is cut off or still filling is left out. */
export function trendOf({ series, interval_seconds: step, agg }: { series: { points: [number, number | null][] }[]; interval_seconds: number; agg: string }, range: { from: number; to: number }, now = Date.now()) {
  const lines = series.map((s) => new Map(s.points))
  return stepsOf(range, step).filter((t) => isWhole(t, step, range, now)).map((t) => {
    const at = lines.map((l) => l.get(t)).filter(isNum)
    const sum = at.reduce((a, b) => a + b, 0)
    return at.length ? (/^(rate|increase|sum)$/.test(agg) ? sum : sum / at.length) : null
  })
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]!
/** The line that went up most: what it usually is lately, against what it was when the range began. It counts from three times as much, and from a difference one would notice. */
export function jumped<T extends { values: (number | null)[] }>(lines: T[], atLeast = 0): { line: T; was: number; now: number } | null {
  let most: { line: T; was: number; now: number } | null = null
  for (const line of lines) {
    const values = line.values.filter(isNum)
    // A tenth of the range at either end: soon enough to tell, and more than one bad moment.
    const n = Math.max(5, Math.ceil(values.length / 10))
    if (values.length < 2 * n) continue
    const [was, now] = [median(values.slice(0, n)), median(values.slice(-n))]
    if (was > 0 && now >= 3 * was && now - was >= atLeast && now / was > (most ? most.now / most.was : 0)) most = { line, was, now }
  }
  return most
}
