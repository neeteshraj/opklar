// One HTTP request for an API check's step, as fetch would make it, on Node's own sockets so that every connection,
// redirects included, goes through the egress check (lib/egress.ts): fetch gives no hook to check addresses.
import { Agent as HttpAgent, type IncomingMessage, request as http } from 'node:http'
import { Agent as HttpsAgent, request as https } from 'node:https'
import { assertTarget, safeLookup } from './egress.ts'

const agents = { http: new HttpAgent({ keepAlive: false }), https: new HttpsAgent({ keepAlive: false }) }
const MAX_REDIRECTS = 5

export type HttpAnswer = { status: number; headers: { get: (name: string) => string | undefined }; text: string }
export type HttpAsk = { method: string; headers: Record<string, string>; body?: string; followRedirects: boolean; deadline: number; maxBody: number }

function once(url: URL, ask: HttpAsk): Promise<{ res: IncomingMessage; text: string }> {
  return new Promise((resolve, reject) => {
    const remaining = ask.deadline - Date.now()
    if (remaining <= 0) return reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' }))
    try {
      assertTarget(url.hostname)
    } catch (err) {
      return reject(err)
    }
    // Plain bodies: Node does not undo compression as fetch does.
    const headers = { 'accept-encoding': 'identity', ...ask.headers, ...(ask.body !== undefined ? { 'content-length': String(Buffer.byteLength(ask.body)) } : {}) }
    const req = (url.protocol === 'https:' ? https : http)(url, { method: ask.method, headers, timeout: remaining, agent: url.protocol === 'https:' ? agents.https : agents.http, lookup: safeLookup as never }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        if (text.length < ask.maxBody) text += chunk
        else res.destroy()
      })
      const done = () => resolve({ res, text: text.slice(0, ask.maxBody) })
      res.on('end', done)
      res.on('close', done)
    })
    req.on('timeout', () => req.destroy(Object.assign(new Error('timed out'), { name: 'TimeoutError' })))
    req.on('error', reject)
    if (ask.body !== undefined) req.write(ask.body)
    req.end()
  })
}

/** The request, following redirects when asked (a 303, or a 301 or 302 to a POST, becomes a GET without its body). */
export async function httpRequest(start: URL, ask: HttpAsk): Promise<HttpAnswer> {
  let url = start
  let current = ask
  for (let hops = 0; ; hops++) {
    const { res, text } = await once(url, current)
    const status = res.statusCode ?? 0
    const location = res.headers.location
    if (current.followRedirects && status >= 300 && status < 400 && location && hops < MAX_REDIRECTS) {
      url = new URL(location, url)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`redirected to ${url.protocol}`)
      if (status === 303 || ((status === 301 || status === 302) && current.method === 'POST')) current = { ...current, method: 'GET', body: undefined }
      continue
    }
    return {
      status,
      text,
      headers: { get: (name) => { const v = res.headers[name.toLowerCase()]; return v === undefined ? undefined : Array.isArray(v) ? v.join(', ') : String(v) } },
    }
  }
}
