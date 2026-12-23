// An error the page threw, as sent with the recording: grouped on Opklar's Exceptions page like the backend's.
import { plainUrl } from './privacy.ts'

export type PageError = { at: number; message: string; type: string; stack: string; page: string }
/** Between two sends: a page failing in a loop must not fill the recording. */
export const MAX_PAGE_ERRORS = 200

const MAX_FRAMES = 30
// Chrome and Edge: "    at fn (https://x/app.js:1:2)". Firefox and Safari: "fn@https://x/app.js:1:2".
const FRAME = /^\s*(?:at (?:(.+?) \()?|(.*?)@)([\w-]+:\/\/\S+?):(\d+):(\d+)\)?\s*$/

/**
 * The frames of a stack, and nothing else of it. A stack opens with the error's message, which may hold personal
 * data, and an inline script's frames name the page's address: that loses its query and its ids, a script's its query.
 */
export function framesOf(error: unknown, base: string) {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return ''
  const head = error.stack.indexOf(error.message)
  const stack = error.message && head >= 0 ? error.stack.slice(head + error.message.length) : error.stack
  const out: string[] = []
  for (const line of stack.split('\n')) {
    const m = FRAME.exec(line)
    if (!m) continue
    const script = m[3]!.split(/[?#]/)[0]!
    const url = /\.[mc]?js$/.test(script) ? script : plainUrl(m[3]!, base)
    const at = `${url}:${m[4]}:${m[5]}`
    const fn = m[1] ?? m[2]
    out.push(fn ? `    at ${fn} (${at})` : `    at ${at}`)
    if (out.length === MAX_FRAMES) break
  }
  return out.join('\n').slice(0, 8000)
}
export const typeOf = (error: unknown) => (error instanceof Error ? String(error.name).slice(0, 200) : '')
