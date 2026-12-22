// Exceptions, taken from span events and logs, and grouped by cause.
import { createHash } from 'node:crypto'
import type { LogRow } from './log.ts'
import { MAX_ERRORS, type ReplayRow, thrownIn } from './replay.ts'
import type { SpanRow } from './span.ts'
import { mapName, type Resolved } from './symbolicate.ts'

/** One occurrence, as stored in the exceptions table. */
export type ExceptionRow = {
  project_id: string
  timestamp: string
  fingerprint: string
  service: string
  type: string
  message: string
  stacktrace: string
  culprit: string
  operation: string
  trace_id: string
  span_id: string
  // The span's parent: an exception whose span has a failing child was passed up, not thrown there.
  parent_span_id: string
  escaped: boolean
  source: 'span' | 'log' | 'page'
  attributes: Record<string, string>
  resource: Record<string, string>
}

// Values that change between occurrences of one bug: ids, numbers, addresses, quoted text.
const VARIABLE: [RegExp, string][] = [
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>'],
  [/\b0x[0-9a-f]+\b/gi, '<hex>'],
  [/\b[0-9a-f]{12,}\b/gi, '<hex>'],
  [/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '<email>'],
  [/\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b/g, '<ip>'],
  [/(["'`]).*?\1/g, '<str>'],
  // Digits glued to units or names too: 2001ms, retry3.
  [/\d+(\.\d+)?/g, '<n>'],
]
export function normalizeMessage(message: string) {
  let m = message.slice(0, 2000)
  for (const [re, to] of VARIABLE) m = m.replace(re, to)
  return m.replace(/\s+/g, ' ').trim()
}

/**
 * Stack frames without what moves between builds and machines: line and column numbers, memory addresses,
 * and the directory a file was deployed to. JavaScript, Python, Java, Go, Ruby and .NET traces all parse.
 */
export function frames(stacktrace: string): string[] {
  const out: string[] = []
  for (const raw of stacktrace.split('\n')) {
    const line = raw.trim()
    const frame =
      /^at\s/.test(line) || /^File\s"/.test(line) || /^\S+\.go:\d+/.test(line) || /^[\w$./<>-]+\.\w+:\d+:in\s/.test(line) || /^\S+\(.*\)$/.test(line)
    if (!frame || /node:internal|<anonymous>|\(native\)/.test(line)) continue
    out.push(
      line
        .replace(/:\d+(:\d+)?(?=\)|$|\s|:)/g, '')
        .replace(/, line \d+/, '')
        .replace(/\+0x[0-9a-f]+/gi, '')
        .replace(/\b0x[0-9a-f]+\b/gi, '')
        .replace(/(?:file:\/\/)?\/?(?:[\w.@-]+\/)+[\w.@-]+/g, shortPath)
        .replace(/\s+/g, ' ')
        .trim(),
    )
  }
  return out
}

/** /srv/releases/42/src/pay.ts -> src/pay.ts; /home/u/app/node_modules/stripe/lib/x.js -> node_modules/stripe/lib/x.js */
function shortPath(path: string) {
  const vendored = path.lastIndexOf('node_modules/')
  return vendored >= 0 ? path.slice(vendored) : path.split('/').slice(-2).join('/')
}

/** The group an exception belongs to: same service, same type, and the same top of the stack (or message). */
export function fingerprint(service: string, type: string, message: string, stacktrace: string) {
  const top = frames(stacktrace).slice(0, 5)
  const basis = [service, type, ...(top.length ? top : [normalizeMessage(message)])].join('\n')
  return createHash('sha256').update(basis).digest('hex').slice(0, 16)
}

function occurrence(base: Omit<ExceptionRow, 'fingerprint' | 'culprit' | 'type' | 'message' | 'stacktrace'>, a: Record<string, string>): ExceptionRow {
  const type = (a['exception.type'] || 'Error').slice(0, 256)
  const message = (a['exception.message'] ?? '').slice(0, 4096)
  const stacktrace = (a['exception.stacktrace'] ?? '').slice(0, 32_768)
  return {
    ...base,
    type,
    message,
    stacktrace,
    fingerprint: fingerprint(base.service, type, message, stacktrace),
    culprit: (frames(stacktrace)[0] ?? base.operation).slice(0, 512),
  }
}

const KEPT = ['http.route', 'http.request.method', 'url.path', 'enduser.id', 'user.id', 'db.system.name', 'rpc.method', 'messaging.destination.name']
const pickAttributes = (a: Record<string, string>) => Object.fromEntries(KEPT.filter((k) => a[k]).map((k) => [k, a[k]!.slice(0, 512)]))

/** Every "exception" event recorded on a span. */
export function exceptionsFromSpans(spans: SpanRow[]): ExceptionRow[] {
  const out: ExceptionRow[] = []
  for (const s of spans) {
    for (const e of s.events) {
      if (e.name !== 'exception') continue
      let a: Record<string, string>
      try {
        a = JSON.parse(e.attributes)
      } catch {
        continue
      }
      out.push(
        occurrence(
          {
            project_id: s.project_id,
            timestamp: e.timestamp,
            service: s.service,
            operation: s.name,
            trace_id: s.trace_id,
            span_id: s.span_id,
            parent_span_id: s.parent_span_id,
            escaped: a['exception.escaped'] === 'true',
            source: 'span',
            attributes: pickAttributes(s.attributes),
            resource: s.resource,
          },
          a,
        ),
      )
    }
  }
  return out
}

/**
 * Logs that carry exception.* attributes. A log written inside a span is skipped: the span's own
 * exception event is the same failure, and counting both would double it.
 */
export function exceptionsFromLogs(logs: LogRow[]): ExceptionRow[] {
  return logs
    .filter((l) => !l.span_id && (l.attributes['exception.type'] || l.attributes['exception.stacktrace']))
    .map((l) =>
      occurrence(
        {
          project_id: l.project_id,
          timestamp: l.timestamp,
          service: l.service,
          operation: l.scope || '',
          trace_id: l.trace_id,
          span_id: l.id,
          parent_span_id: '',
          escaped: false,
          source: 'log',
          attributes: pickAttributes(l.attributes),
          resource: l.resource,
        },
        { 'exception.message': l.body, ...l.attributes },
      ),
    )
}

const BROWSERS: [RegExp, string][] = [[/Edg(e|A|iOS)?\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\/|FxiOS\//, 'Firefox'], [/Chrome\/|CriOS\//, 'Chrome'], [/Safari\//, 'Safari']]
/** A mapped stack as code reads: only frames of the original source, whose names a rebuild does not change. */
const original = (frames: Resolved[]) => frames.flatMap((f) => (f.original ? [`at ${f.function ? `${f.function} ` : ''}(${f.original.source.replace(/^[\w-]+:\/\/|\?.*$/g, '')}:${f.original.line})`] : []))

/**
 * Errors thrown in the page, from a session replay's chunk. `resolve` maps a stack back to source. Minified names
 * and files change with every build, so only a mapped stack decides the group; without one, the message does.
 */
export async function exceptionsFromReplay(row: ReplayRow, resolve: (release: string, stack: string) => Promise<Resolved[]>): Promise<ExceptionRow[]> {
  if (!row.errors) return []
  let thrown: ReturnType<typeof thrownIn>
  try {
    thrown = thrownIn(row)
  } catch {
    // A payload that does not read must not keep the recording from being stored.
    return []
  }
  const { errors, service: named, release } = thrown
  const place = (url: string) => (URL.canParse(url) ? new URL(url) : undefined)
  const [from, to] = [Date.parse(`${row.started_at}Z`), Date.parse(`${row.ended_at}Z`)]
  const service = named || place(row.url)?.host || 'web'
  const browser = BROWSERS.find(([re]) => re.test(row.user_agent))?.[1]
  const out: ExceptionRow[] = []
  for (const [i, e] of errors.slice(0, MAX_ERRORS).entries()) {
    // A browser extension's failure is not the page's.
    if (/^\s*at (?:.+? \()?[\w-]+-extension:/.test(e.stack)) continue
    const said = e.message.replace(/^(?:Uncaught )?(?:\(in promise\) )?/, '')
    const type = e.type || /^(\w*(?:Error|Exception))\b/.exec(said)?.[1] || 'Error'
    const message = said.startsWith(type) ? said.slice(type.length).replace(/^:?\s*/, '') : said
    const mapped = e.stack ? await resolve(release, e.stack) : []
    const code = original(mapped)
    const page = place(e.page || row.url)?.pathname ?? ''
    const top = mapped[0]
    out.push({
      project_id: row.project_id,
      timestamp: new Date(Math.min(Math.max(e.at, from), to)).toISOString().replace('T', ' ').slice(0, -1),
      // An unnamed function is only known by its file: what the error says tells its bugs apart.
      fingerprint: fingerprint(service, code.length && !mapped[0]!.function ? `${type}\n${normalizeMessage(message)}` : type, message, code.join('\n')),
      service,
      type,
      message,
      stacktrace: e.stack && `${type}: ${message}\n${e.stack}`,
      culprit: (frames(code.join('\n'))[0] ?? (top ? `at ${top.fn ? `${top.fn} ` : ''}(${mapName(top.url).slice(0, -4)})` : page)).slice(0, 512),
      operation: page,
      trace_id: '',
      // The same each time the chunk is processed, so a retry adds nothing.
      span_id: createHash('sha256').update(`${row.session_id}\n${row.chunk}\n${i}`).digest('hex').slice(0, 16),
      parent_span_id: '',
      escaped: true,
      source: 'page',
      attributes: { 'session.id': row.session_id, 'anonymous.id': row.anonymous_id, 'url.path': page, ...(row.user_id && { 'enduser.id': row.user_id }), ...(browser && { 'browser.name': browser }) },
      resource: { 'service.name': service, ...(release && { 'service.version': release }) },
    })
  }
  return out
}
