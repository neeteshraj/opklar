import assert from 'node:assert/strict'
import { test } from 'node:test'
import { overallOf, renderPage, type Summary } from './render.ts'

test('overall status from components', () => {
  assert.equal(overallOf([{ status: 'up' }, { status: 'up' }]), 'operational')
  assert.equal(overallOf([{ status: 'up' }, { status: 'down' }]), 'partial')
  assert.equal(overallOf([{ status: 'down' }, { status: 'unknown' }]), 'major')
  assert.equal(overallOf([{ status: 'unknown' }]), 'unknown')
})

test('the page escapes everything people typed, and colours each day', () => {
  const days = ['2026-12-19', '2026-12-20', '2026-12-21']
  const s: Summary = {
    title: 'Acme <script>alert(1)</script>',
    description: 'Status of "our" services & APIs',
    overall: 'partial',
    updated_at: '2026-12-21T10:00:00.000Z',
    components: [
      { name: 'API <img src=x onerror=alert(1)>', status: 'down', uptime: 0.98765, days: [{ day: '2026-12-20', n: 100, failed: 2 }, { day: '2026-12-21', n: 100, failed: 50 }] },
      { name: 'Website', status: 'up', uptime: 1, days: [{ day: '2026-12-21', n: 10, failed: 0 }] },
    ],
  }
  const html = renderPage(s, days)
  assert.ok(!html.includes('<script>'), 'title escaped')
  assert.ok(!html.includes('<img'), 'component name escaped')
  assert.ok(html.includes('&#60;script&#62;'))
  assert.ok(html.includes('Some systems are down'))
  assert.ok(html.includes('98.76% uptime'), 'uptime rounds down, never up')
  assert.ok(html.includes('class="none" title="2026-12-19: no data"'))
  assert.ok(html.includes('class="some" title="2026-12-20: 2 of 100 checks failed"'))
  assert.ok(html.includes('class="bad" title="2026-12-21: 50 of 100 checks failed"'))
  assert.ok(!/<script/i.test(html), 'no script at all')
})
