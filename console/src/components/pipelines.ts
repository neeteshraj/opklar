// What a log pipeline is, and what it does in words: "Debug lines from auth: never stored".

/** The same shapes as the API's (services/shared/log-pipeline.ts). A step reads a field: `body` is the message, anything else an attribute. */
export type Step =
  | { type: 'parse_json'; from: string }
  | { type: 'regex'; from: string; pattern: string }
  | { type: 'set_level'; from: string }
  | { type: 'set_body'; from: string }
  | { type: 'set_service'; from: string }
  | { type: 'add'; key: string; value: string }
  | { type: 'rename'; from: string; to: string }
  | { type: 'remove'; keys: string[] }
  | { type: 'mask'; pattern: string; replacement: string }
  | { type: 'drop' }
export type Filter = { services: string[]; levels: string[]; contains: string; attribute: { key: string; value: string } | null }
export type Spec = { name: string; enabled: boolean; position: number; filter: Filter; processors: Step[] }
export type Pipeline = Spec & { id: string }
/** A line as the preview shows it, before the steps or after them. */
export type Shown = { time: string; service: string; level: string; body: string; attributes: Record<string, string> }

const and = new Intl.ListFormat('en-GB')
const field = (from: string) => (from === 'body' ? 'the message' : `“${from}”`)
export const LEVELS: Record<string, string> = { fatal: 'fatal', error: 'error', warn: 'warning', info: 'info', debug: 'debug', trace: 'trace', unknown: 'unlabelled' }

/** Which lines it is for: "Warning and error lines from auth that contain “token”". */
export function linesOf({ levels, services, contains, attribute }: Filter) {
  const said = [
    levels.length > 0 && and.format(levels.map((l) => LEVELS[l] ?? l)),
    'lines',
    services.length > 0 && `from ${and.format(services)}`,
    contains && `that contain “${contains}”`,
    attribute && `where ${attribute.key} is ${attribute.value || 'set'}`,
  ].filter(Boolean).join(' ')
  return said === 'lines' ? 'Every line' : said[0]!.toUpperCase() + said.slice(1)
}

/** The names a pattern gives to what it takes out: `(?<status>\d+)` is status. */
export const namesIn = (pattern: string) => [...pattern.matchAll(/\(\?<([\p{L}_$][\p{L}\d_$]*)>/gu)].map((m) => m[1]!)

const TAKES: Partial<Record<Step['type'], string>> = { set_level: 'the level', set_body: 'the message', set_service: 'the service' }
function says(s: Step) {
  switch (s.type) {
    case 'parse_json': return s.from === 'body' ? 'read as JSON' : `read ${field(s.from)} as JSON`
    case 'regex': return `take ${and.format(namesIn(s.pattern)) || 'values'} out of ${field(s.from)}`
    case 'add': return `set ${s.key} to “${s.value}”`
    case 'rename': return `rename ${s.from} to ${s.to}`
    case 'remove': return `remove ${and.format(s.keys)}`
    case 'mask': return s.replacement ? `write ${s.replacement} over every match` : 'cut out every match'
    case 'drop': return 'never stored'
    default: return `take ${TAKES[s.type]} from ${field(s.from)}`
  }
}

/** What it does to them, in order: "read as JSON, take the level from “level” and the message from “msg”". */
export function stepsOf(steps: Step[]) {
  const parts: string[][] = []
  steps.forEach((s, i) => {
    // What is taken from one field after another is said in one go.
    if (i && TAKES[s.type] && TAKES[steps[i - 1]!.type]) parts.at(-1)!.push(says(s).slice('take '.length))
    else parts.push([says(s)])
  })
  return parts.map((p) => and.format(p)).join(', ')
}

/** Whether a step has all it needs. A value may be empty, and so may what is written over a match. */
export const ready = (s: Step) => Object.values({ ...s, value: '-', replacement: '-' }).every((v) => v.length > 0)

/** What the server says is wrong, without the address of the step it is about: `at` is which one. A pattern is not said again. */
export function problemOf(message: string): { at?: number; says: string } {
  const found = /^processors\.(\d+)\.\w+(?:\.\d+)?: (?:not a valid pattern: Invalid regular expression: .*: )?([^]+)$/.exec(message)
  return found ? { at: Number(found[1]), says: found[2]![0]!.toUpperCase() + found[2]!.slice(1) } : { says: message }
}

/** What the steps did to the attributes of a line. */
export function changesOf(before: Shown, after: Shown) {
  const was = before.attributes
  const now = Object.entries(after.attributes)
  return {
    New: now.filter(([k]) => !(k in was)),
    Changed: now.filter(([k, v]) => k in was && was[k] !== v),
    Gone: Object.entries(was).filter(([k]) => !(k in after.attributes)),
  }
}
