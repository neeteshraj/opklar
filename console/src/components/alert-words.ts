// An alert rule in the words one would say: what it watches, when it fires, how it stands, and what happened to it.
// No React here: tested on its own.
import type { Tone } from '@/components/kit'
import type { AlertCondition, AlertEvent, AlertRule, PanelQuery } from '../lib/api.ts'
import { compact, isNum, roughly, until } from '../lib/format.ts'
import { isShare, queryFormat, queryLabel, UPTIME_LABEL } from '../lib/query.ts'

export type Print = (v: number | null | undefined) => string

/** How much a page jumps about is a score: 0.1, not 10%. */
export const isScore = (q: PanelQuery) => (q.source === 'vitals' ? q.metric === 'CLS' && q.stat !== 'poor_share' : q.source === 'uptime' && q.measure === 'cls')
/** What stands in a rule for a number that nobody has typed yet. */
const OPEN = '…'
/** How a rule's values print. A limit is said without needless zeros: 1.5 s, not 1.50 s. */
export function printOf(q: PanelQuery, metricUnit?: string): { value: Print; limit: Print } {
  const value = isScore(q) ? compact : queryFormat(q, metricUnit)
  return { value, limit: (v) => (isNum(v) ? value(v).replace(/\.?0+(?=\u00a0s$)/, '') : OPEN) }
}

const joined = (type: 'conjunction' | 'disjunction') => {
  const list = new Intl.ListFormat('en-GB', { type })
  return (all: string[]) => list.format(all)
}
/** "a, b and c". */
export const and = joined('conjunction')
/** "a, b or c". */
export const or = joined('disjunction')
/** 10 minutes, an hour, 2 hours. */
const span = (minutes: number) => (!isNum(minutes) ? `${OPEN} minutes` : minutes === 1 ? 'a minute' : minutes === 60 ? 'an hour' : minutes % 60 ? `${minutes} minutes` : `${minutes / 60} hours`)
const inTheLast = (minutes: number) => `in the last ${span(minutes).replace(/^an? /, '')}`

const TRACES: Record<string, string> = { rate: 'requests to', errors: 'failed requests to', error_rate: 'error rate of' }
/** How many values become one, before the name of what they are: "highest", "p95 of". */
const METRICS: Record<string, string> = { avg: 'average', max: 'highest', min: 'lowest', sum: 'total' }
const taken = (agg = '') => METRICS[agg] ?? (agg && `${agg} of`)
const groupsOf = (q: PanelQuery) => [q.group_by ?? []].flat()

/** What is measured, without what splits or filters it: "p95 of GET /search in search", "error logs of mail". */
export function subject(q: PanelQuery) {
  if (q.source === 'metrics') return `${taken(q.agg)} ${q.metric}`.trim()
  if (q.source === 'traces') {
    const services = and(q.service ?? [])
    return `${TRACES[q.measure] ?? `${q.measure} of`} ${q.operation ? `${q.operation}${services && ` in ${services}`}` : services || (q.group_by ? `each ${q.group_by}` : 'all services')}`
  }
  if (isShare(q) && q.source === 'replays') return `${q.measure === 'error_free' ? 'visits' : 'people'}${q.service?.length || q.release ? ` of ${[...(q.service ?? []), q.release].filter(Boolean).join(' ')}` : ''} free of errors`
  if (q.source === 'vitals') return `${q.stat === 'poor_share' ? `share of visits with a poor ${q.metric}` : `${taken(q.stat ?? 'p75')} ${q.metric}`}${q.page ? ` at ${q.page}` : ''}${q.device ? ` on ${q.device}` : ''}`
  if (q.source === 'uptime') {
    const how = taken(q.stat ?? 'avg')
    const what = UPTIME_LABEL[q.measure]!
    const of = q.tag ? ` of those tagged ${q.tag}` : q.check?.length ? ` of ${q.check.length === 1 ? 'one check' : `${q.check.length} checks`}` : ''
    return `${q.measure === 'failed_share' ? `share of failed ${of ? 'runs' : 'checks'}` : `${how} ${/of$/.test(how) && /time/.test(what) ? 'the ' : ''}${what}`}${of}`
  }
  // One group has no name of its own here: the alert has it.
  if (q.source === 'exceptions' && q.fingerprint && !q.type) return queryLabel({ ...q, type: 'exceptions of this kind' })
  return `${queryLabel(q)}${q.source === 'profiles' && q.function ? ` of ${q.service}` : ''}`
}

/** Log lines, exceptions and clicks: things that are counted, and of which none is good news. */
export const isCount = (q: PanelQuery) => q.source === 'logs' || q.source === 'exceptions' || (q.source === 'replays' && !isShare(q))
/** Whether a rule counts things in its whole window, so that its limit is a number of them. */
const counts = (q: PanelQuery, c: AlertCondition) => c.type === 'threshold' && c.reduce === 'sum' && isCount(q) && !('measure' in q && q.measure === 'rate')
/** One of them: "error log of mail". */
const one = (many: string) => many.replace(/\b(log|exception|click|session)s\b/, '$1')
/**
 * Whether "no data" only means that there was nothing to count, which is quiet for a rule that minds too many. A server
 * that counts it as 0 answers "ok" itself, unless nothing else came from the project either: that is no good news.
 */
export const isNone = (q: PanelQuery, c: AlertCondition, s: { state: string; message: string } | null) =>
  s?.state === 'nodata' && s.message.startsWith('No data') && !s.message.includes('nor anything else') && isCount(q) && (c.type === 'threshold' ? c.op === 'above' : c.type !== 'anomaly' || c.direction === 'above')

/** What a rule fires for, and how it is judged over time. */
function parts(q: PanelQuery, c: AlertCondition, limit: Print): [what: string, held: string] {
  const services = 'service' in q ? [q.service ?? []].flat() : []
  if (c.type === 'deploy') return [`any deployment${services.length ? ` of ${and(services)}` : ''} that made errors or p95 worse`, inTheLast(c.window_minutes)]
  if (c.type === 'new' || c.type === 'regression') {
    const type = (q.source === 'exceptions' && q.type) || 'exception'
    return [`${c.type === 'new' ? `a new ${type}` : `a solved ${type} that came back`}${services.length ? ` in ${and(services)}` : ''}`, inTheLast(c.window_minutes)]
  }
  const where = 'where' in q && q.where?.length ? ` where ${and(q.where.map((w) => w.replace(':', ' is ')))}` : ''
  const said = subject(q)
  const each = groupsOf(q).filter((g) => !said.includes(`each ${g}`))
  const least = q.source === 'replays' && isShare(q) && (q.min_visits ?? 1) > 1 ? `, with at least ${q.min_visits} ${q.measure === 'error_free' ? 'visits' : 'people'}` : ''
  const apart = `${each.length ? `, each ${and(each)} on its own` : ''}${least}`
  const long = span(c.window_minutes)
  if (c.type === 'anomaly') {
    const how = c.direction === 'both' ? 'unusual' : c.direction === 'above' ? 'unusually high' : 'unusually low'
    const [far, back] = [c.sensitivity, c.baseline_hours].map((n) => (isNum(n) ? n : OPEN))
    return [`${said}${where} ${how}`, `${REDUCED[c.reduce](long)}, ${far}σ from the ${back === 1 ? 'hour' : `${back} hours`} before${apart}`]
  }
  if (counts(q, c)) return [`${c.op === 'below' ? `fewer than ${limit(c.threshold)}` : c.threshold === 0 ? 'any' : `more than ${limit(c.threshold)}`} ${c.threshold === 0 || c.threshold === 1 ? one(said) : said}${where}`, `${inTheLast(c.window_minutes)}${apart}`]
  // The lowest of ten minutes above the line: all of them were. The highest: one was enough.
  const held = isShare(q) ? `over ${long}` : c.reduce === (c.op === 'above' ? 'min' : 'max') ? `for ${long}` : c.reduce === 'max' || c.reduce === 'min' ? `at any time in ${long}` : REDUCED[c.reduce](long)
  return [`${said}${where} ${c.op}\u00a0${limit(c.threshold)}`, `${held}${apart}`]
}
/** The rule as one says it: "p95 of GET /search in search above 1.5 s, on average over 10 minutes". */
export const ruleWords = (q: PanelQuery, c: AlertCondition, limit: Print = printOf(q).limit) => parts(q, c, limit).join(', ').replace(', in the last', ' in the last')
/** A name for a rule that has none: "Error rate of payment above 2%". With plain spaces, as one would type it. */
export const nameFor = (q: PanelQuery, c: AlertCondition, limit: Print) => capital(parts(q, c, limit)[0]).replaceAll('\u00a0', ' ').slice(0, 200)
const REDUCED: Record<Extract<AlertCondition, { type: 'threshold' }>['reduce'], (long: string) => string> = {
  avg: (long) => `on average over ${long}`,
  max: (long) => `at its highest in ${long}`,
  min: (long) => `at its lowest in ${long}`,
  last: () => 'at the latest reading',
  sum: (long) => `in all over ${long}`,
}

/** A capital at the start of a line, but p95 stays p95 and kafka.consumer_group.lag stays what it is called. */
export const capital = (s: string) => (/^(p\d|\S+[._]\S)/.test(s) ? s : s.slice(0, 1).toUpperCase() + s.slice(1))
const nameOf = (labels: Record<string, string>) => Object.values(labels).join(', ')

/**
 * What is wrong, with the number: "db-1, /var/lib/postgresql is at 93%, above 90%". Of a rule that fires. It begins with
 * a capital, unless `first` says otherwise, inside a longer sentence. Names stay as they are.
 */
export function wrongWords(r: AlertRule, print = printOf(r.query), first = capital): string {
  const { query: q, condition: c, state } = r
  const breaches = state?.breaches ?? []
  const worst = breaches.find((b) => b.value === state?.value) ?? breaches[0]
  if (!worst) return r.name
  if (c.type === 'new' || c.type === 'regression') {
    const how = c.type === 'new' ? 'new' : 'back'
    return breaches.length === 1 ? `${worst.labels.group} is ${how}` : `${breaches.length} exceptions are ${how}`
  }
  if (c.type === 'deploy') return breaches.length === 1 ? `${worst.labels.service} ${worst.labels.version} made things worse` : `${breaches.length} deployments made things worse`
  const who = nameOf(worst.labels)
  if (counts(q, c)) return `${who && `${who}: `}${worst.value ? print.value(worst.value) : who ? 'no' : first('no')} ${worst.value === 1 ? one(subject(q)) : subject(q)} ${inTheLast(c.window_minutes)}`
  const against = c.type === 'anomaly' ? `normally ${print.value(worst.expected)}` : `${c.op} ${print.limit(c.threshold)}`
  const said = who || first(subject(q))
  return `${said} ${!who && /^(requests|failed requests|visits|people) /i.test(said) ? 'are' : 'is'} at ${print.value(worst.value)}, ${against}`
}

/** The value that broke the rule, or how many things did where there is no value to them. */
export function valueWords(r: AlertRule, print: { value: Print }): string {
  const word = { new: 'new', regression: 'back', deploy: 'worse' }[r.condition.type as string]
  return word ? `${r.state?.breaches.length} ${word}` : print.value(r.state?.value)
}

/** Whether a rule fires now: one that is switched off never does. */
export const isFiring = (r: AlertRule) => r.enabled && r.state?.state === 'firing'
/** Whether what a rule watches has stopped, so that it cannot say how it stands. */
export const hasNoData = (r: AlertRule) => r.state?.state === 'nodata' && !isNone(r.query, r.condition, r.state)
/** Until when nobody is told, by hand or by a planned silence. */
export const quietUntil = (r: AlertRule) => r.silenced_until ?? r.window?.ends_at ?? null

/** The light of a rule that fires: red when it is critical, as on the overview. */
export const lightOf = (r: AlertRule): Tone => (r.severity === 'warning' || r.severity === 'info' ? 'amber' : 'red')

/** How a rule stands in a list: those that fire first, then what is silenced, without data, quiet, switched off. */
export function standOf(r: AlertRule, now = Date.now()): { rank: number; tone: Tone; words: string } {
  const long = r.state ? roughly(now - Date.parse(r.state.since)) : ''
  const quiet = quietUntil(r)
  if (!r.enabled) return { rank: 4, tone: 'grey', words: 'switched off' }
  if (isFiring(r) && !quiet) return { rank: 0, tone: lightOf(r), words: `for ${long}` }
  if (quiet) return { rank: 1, tone: isFiring(r) ? 'amber' : 'green', words: `silenced until ${until(quiet, now)}` }
  if (hasNoData(r)) return { rank: 2, tone: 'grey', words: `no data for ${long}` }
  return r.state ? { rank: 3, tone: 'green', words: 'quiet' } : { rank: 3, tone: 'grey', words: 'not checked yet' }
}

/** What the server says of the values themselves, after the rule: "images-7c9f4 7". */
const valuesIn = (message: string) => (message.split('): ').slice(1).join('): ') || message.slice(message.indexOf(': ') + 2)).replaceAll(' · ', ', ')

/** The history of rules, newest first, each line with its light and what happened. `about` knows the rule, unless it is gone. */
export function storyOf(events: AlertEvent[], about: (e: AlertEvent) => { rule: AlertRule; print: Print } | undefined): { event: AlertEvent; tone: Tone; words: string }[] {
  const all = events.map((e): AlertEvent => {
    const rule = about(e)?.rule
    return rule && isNone(rule.query, rule.condition, e) ? { ...e, state: 'ok' } : e
  })
  return all.flatMap((e, i) => {
    const known = about(e)
    const earlier = all.slice(i + 1).filter((x) => x.rule_id === e.rule_id)
    const was = earlier[0]?.state
    // A count that found nothing, or something again: quiet before and quiet after, nothing happened.
    if (e.state === 'ok' && (was === 'ok' || (!was && e !== events[i]))) return []
    if (e.state === 'firing') {
      const values = valuesIn(e.message)
      const what = values.startsWith('all ') ? ` at ${known?.print(e.value) ?? values.slice(4)}` : `: ${values}`
      return { event: e, tone: known ? lightOf(known.rule) : 'amber', words: `${was === 'firing' ? 'fires for more' : 'began to fire'}${what}` }
    }
    if (e.state === 'nodata') return { event: e, tone: 'grey', words: e.message.startsWith('Could not evaluate') ? `could not be checked: ${valuesIn(e.message)}` : 'has no data' }
    if (was === 'nodata') return { event: e, tone: 'green', words: 'has data again' }
    // It began with the first of the entries in a row that say it fires.
    const other = earlier.findIndex((x) => x.state !== 'firing')
    const began = (other < 0 ? earlier : earlier.slice(0, other)).at(-1)
    const why = /^The rule was (changed|deleted)/.exec(e.message)?.[1]
    return { event: e, tone: 'green', words: `is over${began ? ` after ${roughly(Date.parse(e.at) - Date.parse(began.at))}` : ''}${why ? `, the rule was ${why}` : ''}` }
  })
}
