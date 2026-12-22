// Incidents: alert events over a window, a rule's audit entries (acks, silences, edits), and people's notes.
import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import type { Window } from '../../lib/http.ts'
import { Repository } from '../../../shared/di.ts'
import type { AlertEvent } from './episodes.ts'

const AT = `formatDateTime(at, '%FT%T.%fZ', 'UTC')`

@Repository(DB)
export class IncidentRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 30, output_format_json_quote_64bit_integers: 0, prefer_column_name_to_alias: 1 })
  }

  events(project: string, w: Window, rule?: string) {
    return this.rows<AlertEvent>(
      `SELECT rule_id, ${AT} AS at, state, value, message FROM alert_events
       WHERE project_id = {project:String} AND at >= fromUnixTimestamp64Milli({from:Int64}) AND at < fromUnixTimestamp64Milli({to:Int64})
         ${rule ? 'AND rule_id = {rule:String}' : ''}
       ORDER BY at LIMIT 20000`,
      { project, from: w.from, to: w.to, rule: rule ?? '' },
    )
  }

  /** What people did to the rule (or uptime check) meanwhile: acknowledged, silenced, changed, tested. */
  actions(project: string, rule: string, w: Window) {
    const check = rule.startsWith('uptime:') ? rule.slice(7) : null
    return this.rows<{ at: string; actor: string; action: string; outcome: string }>(
      `SELECT ${AT} AS at, if(actor_email != '', actor_email, actor_kind) AS actor, action, outcome FROM audit_log
       WHERE project_id = {project:String} AND target = {target:String} AND action LIKE {path:String} AND action NOT LIKE 'GET %'
         AND at >= fromUnixTimestamp64Milli({from:Int64}) AND at < fromUnixTimestamp64Milli({to:Int64})
       ORDER BY at LIMIT 500`,
      { project, target: JSON.stringify({ id: check ?? rule }), path: check ? '% /v1/uptime/:id%' : '% /v1/alerts/:id%', from: w.from, to: w.to },
    )
  }

  /** Acknowledgements in the window, by rule: for time to acknowledge. */
  async acks(project: string, w: Window) {
    const rows = await this.rows<{ at: string; target: string; action: string }>(
      `SELECT ${AT} AS at, target, action FROM audit_log
       WHERE project_id = {project:String} AND action IN ('PUT /v1/alerts/:id/ack', 'PUT /v1/uptime/:id/ack') AND outcome = 'ok'
         AND at >= fromUnixTimestamp64Milli({from:Int64}) AND at < fromUnixTimestamp64Milli({to:Int64})
       ORDER BY at LIMIT 10000`,
      { project, from: w.from, to: w.to },
    )
    return rows.flatMap((r) => {
      try {
        const id = String((JSON.parse(r.target) as { id?: string }).id ?? '')
        return [{ rule: r.action.includes('/v1/uptime/') ? `uptime:${id}` : id, at: r.at }]
      } catch {
        return []
      }
    })
  }

  /** When each rule was last changed: history before that was made under other settings. */
  async ruleChanges(project: string) {
    const rows = await this.rows<{ id: string; updated_at: string }>(
      `SELECT id, formatDateTime(updated_at, '%FT%T.%fZ', 'UTC') AS updated_at FROM alert_rules FINAL WHERE project_id = {project:String} AND NOT deleted`,
      { project },
    )
    return new Map(rows.map((r) => [r.id, Date.parse(r.updated_at)]))
  }

  /** Incidents that have notes, for telling acted-on incidents from ignored ones. */
  async incidentsWithNotes(project: string) {
    const rows = await this.rows<{ incident: string }>(`SELECT DISTINCT incident FROM incident_notes WHERE project_id = {project:String} LIMIT 100000`, { project })
    return new Set(rows.map((r) => r.incident))
  }

  notes(project: string, incident: string) {
    return this.rows<{ at: string; author: string; text: string }>(
      `SELECT ${AT} AS at, author_email AS author, text FROM incident_notes
       WHERE project_id = {project:String} AND incident = {incident:String} ORDER BY at LIMIT 500`,
      { project, incident },
    )
  }

  async review(project: string, incident: string) {
    const [row] = await this.rows<{ updated_at: string; author: string; body: string }>(
      `SELECT formatDateTime(updated_at, '%FT%T.%fZ', 'UTC') AS updated_at, author_email AS author, body FROM incident_reviews FINAL
       WHERE project_id = {project:String} AND incident = {incident:String}`,
      { project, incident },
    )
    return row ?? null
  }

  /** Every review in the project, its latest save: for action items across incidents. */
  allReviews(project: string) {
    return this.rows<{ incident: string; updated_at: string; author: string; body: string }>(
      `SELECT incident, formatDateTime(updated_at, '%FT%T.%fZ', 'UTC') AS updated_at, author_email AS author, body FROM incident_reviews FINAL
       WHERE project_id = {project:String} ORDER BY updated_at DESC LIMIT 2000`,
      { project },
    )
  }

  saveReview(project: string, incident: string, author: string, body: string) {
    return this.insert('incident_reviews', [{ project_id: project, incident, updated_at: chTime(Date.now()), author_email: author, body }])
  }

  addNote(project: string, incident: string, author: { id: string; email: string }, text: string) {
    return this.insert('incident_notes', [{ project_id: project, incident, at: chTime(Date.now()), author_id: author.id, author_email: author.email, text }])
  }
}
