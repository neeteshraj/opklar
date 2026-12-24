import assert from 'node:assert/strict'
import { test } from 'node:test'
import { draft, facts, markdown } from './review.ts'
import type { TimelineItem } from './service.ts'

const timeline: TimelineItem[] = [
  { at: '2026-12-22T07:28:50.000Z', kind: 'deploy', text: 'inc-svc 2.0.0 deployed' },
  { at: '2026-12-22T07:28:51.000Z', kind: 'exception', text: 'New: InventoryLockTimeout in inc-svc (48)' },
  { at: '2026-12-22T07:45:14.000Z', kind: 'fired', text: 'error rate 47.5%' },
  { at: '2026-12-22T07:46:03.000Z', kind: 'action', text: 'acknowledged it', actor: 'Ann' },
  { at: '2026-12-22T07:46:04.000Z', kind: 'note', text: 'Rolling back to 1.0.', actor: 'Ann' },
  { at: '2026-12-22T07:58:14.000Z', kind: 'resolved', text: 'ok' },
  // After it fired: not a suspect.
  { at: '2026-12-22T07:50:00.000Z', kind: 'deploy', text: 'inc-svc 1.0.0 deployed' },
]

test('facts and a draft: time to acknowledge and resolve, the changes just before, the notes', () => {
  const f = facts({ started: '2026-12-22T07:45:14.000Z', ended: '2026-12-22T07:58:14.000Z' }, timeline)
  assert.deepEqual([f.to_ack, f.to_resolve, f.suspects.map((s) => s.text)], [49_000, 780_000, ['inc-svc 2.0.0 deployed', 'New: InventoryLockTimeout in inc-svc (48)']])
  const d = draft('Orders are failing', 'critical', 'alert', f, timeline)
  assert.equal(
    d.summary,
    'Orders are failing (critical) fired at 2026-12-22 07:45 UTC and resolved 13 minutes later. It was acknowledged after 49 seconds. inc-svc 2.0.0 deployed, 16 minutes before. New: InventoryLockTimeout in inc-svc (48), 16 minutes before.\n\nNotes taken during the incident:\n- Ann: Rolling back to 1.0.',
  )
  assert.equal(d.went_badly, '')
  const open = facts({ started: '2026-12-22T07:45:14.000Z', ended: null }, timeline.slice(0, 3))
  assert.match(draft('X', 'warning', 'alert', open, []).summary, /and is still firing\. Nobody acknowledged it\./)
  assert.match(draft('X', 'warning', 'uptime', open, []).summary, /^X \(warning\) went down at 2026-12-22 07:45 UTC and is still down\./)
  assert.equal(draft('X', 'warning', 'alert', open, []).went_badly, 'Nobody acknowledged the alert.')
})

test('markdown: the facts, the written sections that have text, action items as a checklist, the timeline', () => {
  const f = facts({ started: '2026-12-22T07:45:14.000Z', ended: '2026-12-22T07:58:14.000Z' }, timeline)
  const md = markdown('Orders are failing', 'critical', f, { summary: 'Bad deploy.', root_cause: 'Lock held across a call.', went_well: '', went_badly: '', actions: [{ text: 'Add a lock timeout test', owner: 'ann', done: false }, { text: 'Roll back', owner: '', done: true }] }, timeline)
  assert.match(md, /^# Incident review: Orders are failing\n\n- Severity: critical\n- Began: 2026-12-22 07:45:14 UTC\n- Lasted: 13 minutes\n- Time to acknowledge: 49 seconds\n/)
  assert.match(md, /## Root cause\n\nLock held across a call\.\n/)
  assert.doesNotMatch(md, /What went well/)
  assert.match(md, /- \[ \] Add a lock timeout test \(ann\)\n- \[x\] Roll back\n/)
  assert.match(md, /- 2026-12-22 07:45:14 Fired: error rate 47\.5%\n- 2026-12-22 07:46:03 Ann acknowledged it\n- 2026-12-22 07:46:04 Ann: Rolling back to 1\.0\.\n/)
})
