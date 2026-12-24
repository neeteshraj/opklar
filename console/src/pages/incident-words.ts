// What the server writes about an incident, said the way one would tell it. No React here: tested on its own.
import type { AlertCondition, AlertState, PanelQuery } from '../lib/api.ts'
import { duration, roughly } from '../lib/format.ts'

export type Incident = {
  id: string
  rule_id: string
  started: string
  ended: string | null
  end_state: string | null
  first: string
  last: string
  firings: number
  /** Only while it goes on: who took it, by address, or by id. */
  acked_by?: string
  /** An alert rule, or an uptime check (rule_id "uptime:<check>"); null once deleted. */
  rule: { id: string; name: string; severity: string; kind?: 'alert' | 'uptime'; query?: PanelQuery; condition?: AlertCondition } | null
}
export type Entry = { at: string; kind: 'fired' | 'grew' | 'resolved' | 'nodata' | 'action' | 'deploy' | 'exception' | 'note'; text: string; actor?: string; link?: Record<string, string>; bad?: boolean }

export const nameOf = (rule: { name: string } | null, ruleId: string) => rule?.name ?? (ruleId.startsWith('uptime:') ? 'A deleted uptime check' : 'A deleted alert')
export const isCheck = (i: Incident) => i.rule_id.startsWith('uptime:')

/** Times as the console prints them, "2.41 s" for "2410ms", and names without the signs between them. */
const tidy = (s: string) =>
  s.replace(/(?<=\s)(\d+(?:\.\d+)?)ms\b/g, (_, n) => duration(Number(n))).replace(/(?<=\s)(\d+(?:\.\d+)?)s\b/g, '$1\u00a0s').replace(/(?<=in the last )(\d+)m\b/, '$1\u00a0min').replaceAll(' · ', ' ').replaceAll(' → ', ' to ')
/** A limit as one says it: 1.5 s, not 1.50 s. */
const plainly = (s: string) => tidy(` ${s}`).trim().replace(/\.?0+(?=\u00a0s$)/, '')
export const capital = (s: string) => (/^p\d/.test(s) ? s : s.slice(0, 1).toUpperCase() + s.slice(1))

const RULE = /^(.+?) (above|below|away from) (.+?) \((?:(avg|max|min|last|sum) )?over (\d+)m[^)]*\): (.+?)(?: and (\d+) more)?$/
const BROKE = /^(.*?) ?(-?\d[\d.]*(?:%|\/s|ms|s)?(?: [A-Za-z]+)?)(?: \(normal (.+)\))?$/
const METRIC: Record<string, string> = { avg: 'average', max: 'highest', min: 'lowest', sum: 'total' }
const HELD: Record<string, (long: string) => string> = { avg: (t) => ` on average over ${t}`, max: (t) => ` at its highest in ${t}`, min: (t) => ` at its lowest in ${t}`, last: () => ' at the latest reading', sum: (t) => ` in all over ${t}` }

/** The message of a rule with a limit, taken apart: "p95 latency of search above 1500ms (avg over 10m): all 2410ms". */
function takeApart(message: string) {
  const m = RULE.exec(message)
  if (!m) return null
  const [, what = '', op = '', limit = '', reduce = '', minutes = '', list = '', more = '0'] = m
  const broke = list.split(', ').flatMap((one) => {
    const [, who = '', value = '', normal] = BROKE.exec(one) ?? []
    return value ? [{ who: who === 'all' ? '' : who, value, normal }] : []
  })
  if (!broke.length) return null
  const subject = what.replace(/^(p\d+) latency/, '$1').replace(/^(avg|max|min|sum) of /, (_, a: string) => `${METRIC[a]} `).replace(/^(requests|errors)\/s of /, (_, n: string) => (n === 'errors' ? 'failed requests to ' : 'requests to ')).replace(/\/s(?= |$)/, '')
  return { subject, op, limit: plainly(limit), held: HELD[reduce]?.(`${minutes} min`) ?? ` over ${minutes} min`, broke, more: Number(more) }
}

/** What is wrong, in one sentence with the number: "3.04% of requests to payment fail". `over`: what was wrong. */
export function sentenceOf(message: string, over = false): string {
  const said = tidy(message)
  const m = takeApart(message)
  if (m) {
    const { who, value, normal } = m.broke[0]!
    const rest = m.broke.length - 1 + m.more
    const others = rest ? `, and ${rest} more` : ''
    const rate = /^error rate(?: of (.+))?$/.exec(m.subject)
    if (rate) {
      const to = tidy([rate[1], who].filter(Boolean).join(' '))
      return `${value} of requests${to && ` to ${to}`} ${over ? 'failed' : 'fail'}${others}`
    }
    const many = !who && /(?:^| )(?:requests|logs|exceptions|clicks|sessions)(?: |$)/.test(m.subject.split(' of ')[0]!)
    const is = over ? (m.op === 'below' ? 'fell to' : 'reached') : many ? 'are at' : 'is at'
    return `${tidy(who) || capital(m.subject)} ${is} ${plainly(value)}, ${normal ? `normally ${plainly(normal)}` : `${m.op} ${m.limit}`}${others}`
  }
  const [, how, list, more] = /^(New|Resolved) exceptions[^:]*: (.+?)(?: and (\d+) more)?$/.exec(said) ?? []
  if (list) {
    const [first, ...rest] = list.split(', ')
    const n = rest.length + Number(more ?? 0)
    return `${first!.replace(/ \(\d+\)$/, '')} ${over ? 'was' : 'is'} ${how === 'New' ? 'new' : 'back'}${n ? `, and ${n} more` : ''}`
  }
  return said.replace(/^A deploy made things worse: (.+?) \((.+?)\)/, '$1 made things worse: $2')
}

/** An incident under its name in a list: why the check failed, or what is wrong. */
export const briefOf = (i: Incident) => (isCheck(i) ? capital(i.last.split(': ').slice(1).join(': ') || i.last) : sentenceOf(i.last, !!i.ended))

/** The whole of it, for the moment it fired: what was watched, how, and what broke it. */
export function detailOf(message: string): string {
  const m = takeApart(message)
  if (!m) return tidy(message)
  return `${capital(m.subject)} ${m.op} ${m.limit}${m.held}: ${m.broke.map((b) => `${b.who && `${tidy(b.who)} `}${plainly(b.value)}`).join(', ')}${m.more ? `, and ${m.more} more` : ''}`
}

const SCALE: Record<string, number> = { '%': 0.01, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 }
/** What broke a rule, from its message: all that is left of it once the incident is over. */
export function breachesOf(message: string, query: PanelQuery): AlertState['breaches'] {
  const by = [('group_by' in query && query.group_by) || []].flat()
  return (takeApart(message)?.broke ?? []).map(({ who, value }) => ({
    labels: Object.fromEntries(who.split(' · ').flatMap((v, i) => (v && by[i] ? [[by[i], v]] : []))),
    value: Number.parseFloat(value) * (SCALE[/%|[KMGT]B$/.exec(value)?.[0] ?? ''] ?? 1),
  }))
}

/** One entry of the timeline: who or what it is about, what happened to it, and what else there is to say. */
export function tellOf(e: Entry, i: Incident, person: (actor: string) => string): { name: string; words: string; detail?: string } {
  const name = nameOf(i.rule, i.rule_id)
  const lasted = roughly(Date.parse(e.at) - Date.parse(i.started))
  // The rule was changed or deleted meanwhile: that is how it ended, not by getting better.
  const why = /^The (?:rule|check) /.test(e.text) ? e.text : undefined
  switch (e.kind) {
    case 'fired':
      return { name, words: isCheck(i) ? 'went down' : 'began to fire', detail: detailOf(e.text) }
    case 'grew':
      return { name, words: 'fires for more', detail: detailOf(e.text) }
    case 'resolved':
      return { name, words: `${isCheck(i) && !why ? 'answers again' : 'is over'} after ${lasted}`, detail: why }
    case 'nodata':
      return { name, words: 'has no data any more', detail: detailOf(e.text) }
    case 'action':
      return { name: capital(person(e.actor ?? '')), words: e.text.replace(/^acknowledged it/, 'took it') }
    case 'deploy': {
      const [, what = e.text, rest = ''] = /^(.+) deployed(.*)$/s.exec(e.text) ?? []
      return { name: what, words: what === e.text ? '' : `was deployed${rest}` }
    }
    case 'exception': {
      const [, type, service, times, message] = /^New: (.+) in (\S*) \((\d+)\): (.*)$/s.exec(e.text) ?? []
      return type ? { name: type, words: `is new in ${service}, ${times === '1' ? 'once' : `${times} times`}`, detail: message } : { name: '', words: e.text }
    }
    case 'note':
      return { name: capital(person(e.actor ?? '')), words: e.text }
  }
}
