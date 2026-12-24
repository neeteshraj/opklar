import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderPage, type Summary } from './render.ts'

test('the page escapes everything people typed, and colours each day', () => {
  const days = ['2026-12-19', '2026-12-20', '2026-12-21']
  const s: Summary = {
    title: 'Acme <script>alert(1)</script>',
    description: 'Status of "our" services & APIs',
    overall: 'partial',
    incidents: [{ kind: 'incident', title: 'Payments <b>slow</b>', impact: 'major', status: 'identified', components: ['API <x>'], updates: [{ at: '2026-12-21T09:00:00.000Z', status: 'investigating', message: 'Looking <into> it' }, { at: '2026-12-21T09:30:00.000Z', status: 'identified', message: 'Found it' }] }],
    maintenance: [{ kind: 'maintenance', title: 'Database upgrade', status: 'scheduled', components: ['Website'], starts_at: '2026-12-22T02:00:00.000Z', ends_at: '2026-12-22T03:00:00.000Z', updates: [{ at: '2026-12-20T10:00:00.000Z', message: 'Planned' }] }],
    past: [],
    subscribe: '/status/acme/subscribe',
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
  assert.ok(html.includes('100% uptime'))
  assert.ok(html.includes('class="none" title="2026-12-19: no data"'))
  assert.ok(html.includes('class="some" title="2026-12-20: 2 of 100 checks failed"'))
  assert.ok(html.includes('class="bad" title="2026-12-21: 50 of 100 checks failed"'))
  assert.ok(!/<script/i.test(html), 'no script at all')
  assert.ok(!html.includes('<b>slow</b>') && !html.includes('<into>') && !html.includes('<x>'), 'notices escaped')
  assert.ok(html.includes('<details class="notice bad" open>'), 'an open major incident starts expanded')
  assert.ok(html.indexOf('Found it') < html.indexOf('Looking'), 'newest update first')
  assert.ok(html.includes('22 Dec 2026, 02:00 to 03:00 UTC'))
  assert.ok(html.includes('<form class="subscribe" method="post" action="/status/acme/subscribe">'), 'the subscribe form')
  assert.ok(!renderPage({ ...s, subscribe: null }, days).includes('<form'), 'no form when the page takes no subscriptions')
})
