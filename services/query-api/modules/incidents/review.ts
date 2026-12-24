// An incident review: facts drafted from the timeline (how long, how fast it was acknowledged, what changed just
// before), and what people write (what happened, why, what went well and badly, what to do). Pure, so tested
// apart from the storage.
import type { Episode } from './episodes.ts'
import type { TimelineItem } from './service.ts'

export type ActionItem = { text: string; owner: string; done: boolean }
export type Review = { summary: string; root_cause: string; went_well: string; went_badly: string; actions: ActionItem[] }
export type Facts = {
  started: string
  ended: string | null
  /** ms from firing to the first acknowledgement, and to the end. */
  to_ack: number | null
  to_resolve: number | null
  /** Changes just before it fired, the likely suspects. */
  suspects: { at: string; text: string; before_ms: number }[]
}

/** "49 seconds", "13 minutes", "2 hours 5 minutes". */
const span = (ms: number) => {
  const of = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`
  const s = Math.round(ms / 1000)
  if (s < 90) return of(s, 'second')
  const m = Math.round(s / 60)
  return m < 90 ? of(m, 'minute') : `${of(Math.floor(m / 60), 'hour')}${m % 60 ? ` ${of(m % 60, 'minute')}` : ''}`
}

export function facts(ep: Pick<Episode, 'started' | 'ended'>, timeline: TimelineItem[]): Facts {
  const fired = Date.parse(ep.started)
  const ack = timeline.find((t) => t.kind === 'action' && t.text.startsWith('acknowledged') && Date.parse(t.at) >= fired)
  return {
    started: ep.started,
    ended: ep.ended,
    to_ack: ack ? Date.parse(ack.at) - fired : null,
    to_resolve: ep.ended ? Date.parse(ep.ended) - fired : null,
    suspects: timeline
      .filter((t) => (t.kind === 'deploy' || t.kind === 'exception') && Date.parse(t.at) <= fired)
      .map((t) => ({ at: t.at, text: t.text, before_ms: fired - Date.parse(t.at) })),
  }
}

/** A first draft from the facts and the notes: people correct it and write the rest. */
export function draft(name: string, severity: string, kind: 'alert' | 'uptime', f: Facts, timeline: TimelineItem[]): Review {
  const [began, over, still] = kind === 'uptime' ? ['went down', 'was back', 'down'] : ['fired', 'resolved', 'firing']
  const lines = [
    `${name} (${severity}) ${began} at ${f.started.slice(0, 16).replace('T', ' ')} UTC and ${f.to_resolve !== null ? `${over} ${span(f.to_resolve)} later` : `is still ${still}`}.`,
    f.to_ack !== null ? `It was acknowledged after ${span(f.to_ack)}.` : 'Nobody acknowledged it.',
    ...f.suspects.map((s) => `${s.text}, ${span(s.before_ms)} before.`),
  ]
  const notes = timeline.filter((t) => t.kind === 'note').map((t) => `- ${t.actor ? `${t.actor}: ` : ''}${t.text}`)
  return {
    summary: [lines.join(' '), ...(notes.length ? ['', 'Notes taken during the incident:', ...notes] : [])].join('\n'),
    root_cause: '',
    went_well: '',
    went_badly: f.to_ack === null ? 'Nobody acknowledged the alert.' : '',
    actions: [],
  }
}

/** What a line of the timeline begins with, where its text does not say what it is. */
const SAYS: Partial<Record<TimelineItem['kind'], string>> = { fired: 'Fired: ', grew: 'Grew: ', resolved: 'Resolved: ', nodata: 'No data: ' }

/** The review as Markdown, to paste where the team writes these up. */
export function markdown(name: string, severity: string, f: Facts, r: Review, timeline: TimelineItem[]) {
  const t = (iso: string) => iso.slice(0, 19).replace('T', ' ')
  const section = (title: string, body: string) => (body.trim() ? [`## ${title}`, '', body.trim(), ''] : [])
  return [
    `# Incident review: ${name}`,
    '',
    `- Severity: ${severity}`,
    `- Began: ${t(f.started)} UTC`,
    `- ${f.to_resolve !== null ? `Lasted: ${span(f.to_resolve)}` : 'Not over yet'}`,
    `- Time to acknowledge: ${f.to_ack !== null ? span(f.to_ack) : 'not acknowledged'}`,
    '',
    ...section('Summary', r.summary),
    ...section('Root cause', r.root_cause),
    ...section('What went well', r.went_well),
    ...section('What went badly', r.went_badly),
    ...(r.actions.length ? ['## Action items', '', ...r.actions.map((a) => `- [${a.done ? 'x' : ' '}] ${a.text}${a.owner ? ` (${a.owner})` : ''}`), ''] : []),
    '## Timeline (UTC)',
    '',
    ...timeline.map((e) => `- ${t(e.at)} ${SAYS[e.kind] ?? ''}${e.actor ? `${e.actor}${e.kind === 'note' ? ':' : ''} ` : ''}${e.text.replace(/\n/g, ' ')}`),
    '',
  ].join('\n')
}
