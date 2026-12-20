import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { policyFor } from './console-csp.ts'

test('only the page’s own inline scripts are allowed, by hash', () => {
  const inline = 'self.__next_f.push([1,"x"])'
  const html = `<script src="/console/_next/a.js"></script><script>${inline}</script><script id="t" type="text/javascript">${inline}</script><script></script>`
  const hash = createHash('sha256').update(inline).digest('base64')
  const scripts = policyFor(html).split('; ').find((d) => d.startsWith('script-src'))
  assert.equal(scripts, `script-src 'self' 'sha256-${hash}'`)
  assert.match(policyFor('<p>no scripts</p>'), /script-src 'self';/)
})
