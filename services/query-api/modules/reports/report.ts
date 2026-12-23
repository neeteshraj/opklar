// The weekly reliability report: what went wrong in a project over a week, how fast people responded, and what is
// still to do, as an email (text and HTML). Pure, so tested apart from the queries and the mailer.

export type ReportIncident = { name: string; severity: string; started: string; ended: string | null; to_ack: number | null }
export type ReportAction = { text: string; owner: string; incident: string }
export type ReportInput = {
  project: string
  from: number
  to: number
  incidents: ReportIncident[]
  worse_deploys: { service: string; version: string; at: string }[]
  open_actions: ReportAction[]
  /** Where links in the email go: this server's console. */
  console: string
  projectId: string
}

const median = (v: number[]) => {
  if (!v.length) return null
  const s = [...v].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}
export const span = (ms: number | null) => {
  if (ms === null) return 'n/a'
  const s = Math.round(ms / 1000)
  if (s < 90) return `${s}s`
  const m = Math.round(s / 60)
  return m < 90 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export function stats(r: ReportInput) {
  const resolved = r.incidents.filter((i) => i.ended)
  const durations = resolved.map((i) => Date.parse(i.ended!) - Date.parse(i.started))
  const acks = r.incidents.flatMap((i) => (i.to_ack === null ? [] : [i.to_ack]))
  const bySeverity: Record<string, number> = {}
  for (const i of r.incidents) bySeverity[i.severity] = (bySeverity[i.severity] ?? 0) + 1
  const byRule = new Map<string, number>()
  for (const i of r.incidents) byRule.set(i.name, (byRule.get(i.name) ?? 0) + 1)
  return {
    incidents: r.incidents.length,
    firing: r.incidents.filter((i) => !i.ended).length,
    by_severity: bySeverity,
    unacknowledged: r.incidents.filter((i) => i.to_ack === null).length,
    median_ack: median(acks),
    median_resolve: median(durations),
    longest: durations.length ? Math.max(...durations) : null,
    noisiest: [...byRule].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5),
  }
}

const resolveText = (s: ReturnType<typeof stats>) => (s.median_resolve === null ? 'none resolved yet' : `median ${span(s.median_resolve)}, longest ${span(s.longest)}`)

/** The email: a subject, and the same report as text and as HTML. */
export function render(r: ReportInput) {
  const s = stats(r)
  const link = (path: string) => `${r.console}/console${path}${path.includes('?') ? '&' : '?'}project=${encodeURIComponent(r.projectId)}`
  const sev = Object.entries(s.by_severity)
    .sort()
    .map(([k, n]) => `${n} ${k}`)
    .join(', ')
  const subject = `${r.project}: ${s.incidents ? `${s.incidents} incident${s.incidents === 1 ? '' : 's'}` : 'no incidents'} this week${r.open_actions.length ? `, ${r.open_actions.length} action item${r.open_actions.length === 1 ? '' : 's'} open` : ''}`
  const lines = [
    `Reliability of ${r.project}, ${day(r.from)} to ${day(r.to)}`,
    '',
    s.incidents ? `Incidents: ${s.incidents} (${sev})${s.firing ? `, ${s.firing} still firing` : ''}` : 'Incidents: none',
    ...(s.incidents
      ? [
          `Time to acknowledge: median ${span(s.median_ack)}${s.unacknowledged ? `; ${s.unacknowledged} never acknowledged` : ''}`,
          `Time to resolve: ${resolveText(s)}`,
          `Most often: ${s.noisiest.map(([n, c]) => `${n} (${c})`).join(', ')}`,
        ]
      : []),
    r.worse_deploys.length ? `Deploys that made things worse: ${r.worse_deploys.map((d) => `${d.service} ${d.version}`).join(', ')}` : 'Deploys that made things worse: none',
    '',
    r.open_actions.length ? `Open action items (${r.open_actions.length}):` : 'Open action items: none',
    ...r.open_actions.slice(0, 15).map((a) => `- ${a.text}${a.owner ? ` (${a.owner})` : ''}, from ${a.incident}`),
    ...(r.open_actions.length > 15 ? [`- and ${r.open_actions.length - 15} more`] : []),
    // Links only from the configured public address: without one, the email has none.
    ...(r.console ? ['', `Incidents: ${link('/incidents')}`, `Action items: ${link('/incidents?view=actions')}`] : []),
  ]
  const row = (k: string, v: string) => `<tr><td style="padding:6px 16px 6px 0;color:#6b6e78;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${v}</td></tr>`
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f6f3;font:14px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1b1c20">
<div style="max-width:620px;margin:0 auto;background:#fff;border:1px solid #e4e4df;border-radius:8px;padding:24px">
<p style="margin:0 0 4px;color:#6b6e78;font-size:12px">Weekly reliability report, ${esc(day(r.from))} to ${esc(day(r.to))}</p>
<h1 style="margin:0 0 16px;font-size:20px;font-weight:600">${esc(r.project)}</h1>
<table style="border-collapse:collapse;width:100%">
${row('Incidents', s.incidents ? `<b>${s.incidents}</b> (${esc(sev)})${s.firing ? `, <b style="color:#d0304b">${s.firing} still firing</b>` : ''}` : 'None')}
${s.incidents ? row('Time to acknowledge', `median ${esc(span(s.median_ack))}${s.unacknowledged ? `; <b style="color:#d0304b">${s.unacknowledged} never acknowledged</b>` : ''}`) : ''}
${s.incidents ? row('Time to resolve', esc(resolveText(s))) : ''}
${s.incidents ? row('Most often', s.noisiest.map(([n, c]) => `${esc(n)} (${c})`).join('<br>')) : ''}
${row('Deploys that made things worse', r.worse_deploys.length ? r.worse_deploys.map((d) => `${esc(d.service)} ${esc(d.version)}`).join('<br>') : 'None')}
</table>
<h2 style="margin:20px 0 8px;font-size:15px;font-weight:600">Open action items${r.open_actions.length ? ` (${r.open_actions.length})` : ''}</h2>
${r.open_actions.length ? `<ul style="margin:0;padding-left:18px">${r.open_actions.slice(0, 15).map((a) => `<li style="margin:4px 0">${esc(a.text)}${a.owner ? ` <span style="color:#6b6e78">(${esc(a.owner)})</span>` : ''}<br><span style="color:#6b6e78;font-size:12px">from ${esc(a.incident)}</span></li>`).join('')}${r.open_actions.length > 15 ? `<li>and ${r.open_actions.length - 15} more</li>` : ''}</ul>` : '<p style="margin:0;color:#6b6e78">None: nothing left to do.</p>'}
${r.console ? `<p style="margin:20px 0 0"><a href="${esc(link('/incidents'))}" style="color:#5b4bd5">Incidents</a> &nbsp;·&nbsp; <a href="${esc(link('/incidents?view=actions'))}" style="color:#5b4bd5">Action items</a></p>` : ''}
</div>
<p style="max-width:620px;margin:12px auto 0;color:#6b6e78;font-size:12px">Sent by Opklar. Change who gets it under Settings, Weekly report.</p>
</body></html>`
  return { subject, text: lines.join('\n'), html }
}

/** When this week's report is due: the latest weekday/hour (UTC) at or before now. */
export function dueAt(now: number, weekday: number, hour: number) {
  const d = new Date(now)
  const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() - weekday + 7) % 7), hour)
  return at > now ? at - 7 * 86_400_000 : at
}
