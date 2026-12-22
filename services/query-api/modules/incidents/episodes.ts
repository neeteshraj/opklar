// Incidents from alert events: each time a rule starts firing, until it stops (ok, or no data). Pure, so tested
// apart from the queries.

export type AlertEvent = { rule_id: string; at: string; state: string; value: number | null; message: string }
export type Episode = {
  /** rule id and the start, in ms: stable, and readable back. */
  id: string
  rule_id: string
  started: string
  ended: string | null
  /** How it ended: ok (resolved) or nodata. */
  end_state: string | null
  /** The first message, and the latest while it lasted (new series or groups joining). */
  first: string
  last: string
  /** Firings recorded while open: the first, and each time something new joined. */
  firings: number
}

export const episodeId = (rule: string, startedMs: number) => `${rule}~${startedMs}`

/** Events in any order: episodes, newest first. One still firing has no end. */
export function episodes(events: AlertEvent[]): Episode[] {
  const byRule = new Map<string, AlertEvent[]>()
  for (const e of events) byRule.set(e.rule_id, [...(byRule.get(e.rule_id) ?? []), e])
  const out: Episode[] = []
  for (const [rule, list] of byRule) {
    let open: Episode | null = null
    for (const e of list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
      if (e.state === 'firing') {
        if (open) {
          open.firings++
          open.last = e.message
        } else open = { id: episodeId(rule, Date.parse(e.at)), rule_id: rule, started: e.at, ended: null, end_state: null, first: e.message, last: e.message, firings: 1 }
      } else if (open) {
        open.ended = e.at
        open.end_state = e.state
        out.push(open)
        open = null
      }
    }
    if (open) out.push(open)
  }
  return out.sort((a, b) => Number(!!a.ended) - Number(!!b.ended) || Date.parse(b.started) - Date.parse(a.started))
}
