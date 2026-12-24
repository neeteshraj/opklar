// What could not be stored, in words: what it was, what is wrong with it, and where in it.
import type { DeadLetter } from '../lib/api.ts'

const KINDS: Record<string, [one: string, more: string]> = {
  events: ['event', 'events'],
  spans: ['span', 'spans'],
  logs: ['log line', 'log lines'],
  metrics: ['metric point', 'metric points'],
  replay: ['part of a replay', 'parts of replays'],
  profiles: ['profile', 'profiles'],
}
/** "telemetry.spans.raw/4/52219" is a span. */
export const kindOf = (source: string, n = 1) => (KINDS[source.split('.')[1] ?? ''] ?? ['message', 'messages'])[n === 1 ? 0 : 1]

/** "3 spans, 2 log lines and 1 metric point" */
export function counted(letters: { source: string }[]) {
  const topics = letters.map((l) => l.source.split('.').slice(0, 2).join('.'))
  const parts = [...new Set(topics)].map((topic) => {
    const n = topics.filter((t) => t === topic).length
    return `${n} ${kindOf(topic, n)}`
  })
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '')
}

const TYPES: Record<string, string> = { string: 'text', number: 'a number', int: 'a whole number', boolean: 'true or false', array: 'a list', object: 'a set of fields', null: 'nothing', NaN: 'something that is no number' }
const WORDS: [RegExp, (...found: string[]) => string][] = [
  [/^Invalid input: expected \w+, received undefined$/, () => 'is missing'],
  [/^Invalid input: expected (\w+), received (\w+)$/, (want, got) => `should be ${TYPES[want] ?? want}, but ${TYPES[got] ?? got} was sent`],
  [/^Invalid option: expected one of (.+)$/, (list) => `should be one of ${list.replaceAll('"', '').replaceAll('|', ', ')}`],
  [/^Invalid string: must match pattern/, () => 'does not have the right form'],
  [/^Invalid (.+)$/, (what) => `is not a valid ${what}`],
  [/^Too small: expected string to have >=1 characters$/, () => 'is empty'],
  [/^Too big: expected string to have <=(\d+) characters$/, (n) => `is longer than ${n} characters`],
  [/^Too big: expected array to have <=(\d+) items$/, (n) => `has more than ${n} items`],
  [/^Too (?:small|big): expected \w+ to be [<>]=?(.+)$/, (n) => `is past its limit of ${n}`],
]

/**
 * What a validation error says, as one would say it: "trace_id does not have the right form". Only the first thing
 * that is wrong; `path` is the field it is about. An error of another kind stays as it was written.
 */
export function reasonOf(type: string, message: string): { reason: string; path?: string } {
  if (type === 'SyntaxError') return { reason: 'It is not valid JSON' }
  if (type !== 'SchemaError') return { reason: message }
  const [first = '', ...more] = message.split(/; (?=[\w$./-]+: )/)
  const colon = first.indexOf(': ')
  const [path, said] = [first.slice(0, colon), first.slice(colon + 2)]
  const also = more.length ? `, and ${more.length} more` : ''
  const unknown = /^Unrecognized keys?: (.+)$/.exec(said)
  if (unknown) return { reason: `${unknown[1]!.replaceAll('"', '')} is not a known field${also}`, path: unknown[1]!.split('"')[1] }
  for (const [pattern, words] of WORDS) {
    const found = pattern.exec(said)
    if (found) return { reason: `${path} ${words(...found.slice(1))}${also}`, path }
  }
  return colon > 0 ? { reason: `${path} ${said[0]!.toLowerCase()}${said.slice(1)}${also}`, path } : { reason: message }
}

/** The line of a payload, printed with two spaces a level, where a field stands; -1 if it is not there. */
export function lineOf(lines: string[], path = '') {
  const names = path.split('.')
  const after = (i: number, is: (line: string) => boolean) => lines.findIndex((l, j) => j > i && is(l))
  let at = -1
  let end = lines.length
  for (let from = 0, indent = 2; from < names.length; indent += 2) {
    // A name may have dots of its own, as "http.route" has: the longest that is there.
    let to = names.length
    let next = -1
    for (; to > from; to--) {
      const start = `${' '.repeat(indent)}${JSON.stringify(names.slice(from, to).join('.'))}: `
      next = after(at, (l) => l.startsWith(start))
      if (next >= 0 && next < end) break
    }
    if (to === from) return at
    at = next
    from = to
    // What it opened goes on until a line stands no further in than itself.
    end = after(at, (l) => l.search(/\S/) <= indent)
  }
  return at
}

export type Cause = { key: string; reason: string; path?: string; letters: DeadLetter[] }

/**
 * Those that failed for the same reason together, in the order of the first of each. What a validation error says tells
 * the reasons apart: its id does not, as it is made from the place in the code, where every field is checked.
 */
export function causesOf(letters: DeadLetter[]): Cause[] {
  const causes = new Map<string, Cause>()
  for (const l of letters) {
    const { reason, path } = reasonOf(l.error_type, l.error_message)
    const key = `${kindOf(l.source)} ${/^(Schema|Syntax)Error$/.test(l.error_type) ? reason : l.stack_hash}`
    if (!causes.has(key)) causes.set(key, { key, reason, path, letters: [] })
    causes.get(key)!.letters.push(l)
  }
  return [...causes.values()]
}

/** What was sent, line by line where it is JSON, and by whom: the service, or for an event its name. */
export function sentOf(payload: string): { lines: string[]; by: string } {
  try {
    const sent = JSON.parse(payload) as { service?: unknown; event_name?: unknown } | null
    return { lines: JSON.stringify(sent, null, 2).split('\n'), by: String(sent?.service || sent?.event_name || '') }
  } catch {
    // Not JSON at all, or a very long one that was cut.
    return { lines: payload.split('\n'), by: '' }
  }
}

const and = new Intl.ListFormat('en-GB')
/** "3 log lines from checkout and web", "2 events named signed_up" */
export function whatAndWho(letters: DeadLetter[]) {
  const source = letters[0]!.source
  const all = [...new Set(letters.map((l) => sentOf(l.payload).by))].filter(Boolean)
  const names = all.length > 3 ? [...all.slice(0, 2), `${all.length - 2} others`] : all
  return `${letters.length} ${kindOf(source, letters.length)}${names.length ? ` ${kindOf(source) === 'event' ? 'named' : 'from'} ${and.format(names)}` : ''}`
}
