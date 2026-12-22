import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FRAMEWORKS } from './replay-frameworks.ts'

test('the website shows the same snippets as the setup guide', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  assert.equal(read('../../../website/lib/replay-frameworks.ts'), read('./replay-frameworks.ts'), 'copy console/src/lib/replay-frameworks.ts to website/lib/')
})

test('every framework carries the server\u2019s addresses, the key and a masking setting', () => {
  for (const f of FRAMEWORKS) {
    const all = f.files({ console: 'https://console.test', ingest: 'https://ingest.test', key: 'the-key' }).map((x) => x.code).join('\n')
    for (const part of ['https://console.test', 'https://ingest.test', 'the-key', /masking/i, 'identify']) assert.match(all, new RegExp(part), `${f.id}: ${part}`)
  }
})
