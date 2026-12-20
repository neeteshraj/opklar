import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const INLINE_SCRIPT = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g

/** The CSP for one page: its inline scripts are allowed by hash, so no other script can run. */
export function policyFor(html: string): string {
  const hashes = [...html.matchAll(INLINE_SCRIPT)]
    .map((m) => m[1] ?? '')
    .filter((body) => body.length > 0)
    .map((body) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`)
  return [
    "default-src 'self'",
    `script-src 'self' ${[...new Set(hashes)].join(' ')}`.trim(),
    // Style attributes come from the charts and the UI library; they cannot run code.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ')
}

/** Policies per HTML file, recomputed when a file changes (a rebuild while the API is running). */
export function consolePolicies() {
  const cache = new Map<string, { mtime: number; policy: string }>()
  return (file: string, mtime: number) => {
    const hit = cache.get(file)
    if (hit?.mtime === mtime) return hit.policy
    const policy = policyFor(readFileSync(file, 'utf8'))
    cache.set(file, { mtime, policy })
    return policy
  }
}
