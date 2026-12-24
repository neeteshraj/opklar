// What a person's page works out from their items, apart from the page: the visits they fall into, and how bad each was.

export type Kind = 'event' | 'request' | 'log' | 'exception' | 'click' | 'page_error'
export type Item = { kind: Kind; at: string; title: string; detail: string; service: string; trace_id: string; span_id: string; level: string; status: number; duration_ms: number; fingerprint: string; failed: boolean; session_id?: string }

/** After nothing for longer than this, what comes next is another visit. */
const PAUSE = 30 * 60_000

/** The visits, the latest first, as the items come; in each of them what happened stands in its order. */
export function visitsOf(items: Item[]) {
  const visits: Item[][] = []
  for (const i of items) {
    const visit = visits.at(-1)
    if (visit && Date.parse(visit.at(-1)!.at) - Date.parse(i.at) <= PAUSE) visit.push(i)
    else visits.push([i])
  }
  return visits.map((v) => v.reverse())
}

/** The server names both kinds of click in its words: "Rage clicks on …", "Dead click on …". */
export const isRage = (i: Item) => i.kind === 'click' && i.title.startsWith('Rage')

/** Red is broken, amber worth a look: a request that was refused, a warning, a click in vain. */
export const badOf = (i: Item) => (i.failed || i.status >= 500 || isRage(i) ? 'red' : i.status >= 400 || i.level === 'warn' || i.kind === 'click' ? 'amber' : undefined)

/**
 * What the servers did for someone while all went well is background: requests and log lines in a row, none of them bad,
 * come as a list of their own, to be told in one line. Fewer than `least` of them stay as they are.
 */
export function folded(items: Item[], least = 3) {
  const out: (Item | Item[])[] = []
  let run: Item[] = []
  const end = () => {
    if (run.length < least) out.push(...run)
    else out.push(run)
    run = []
  }
  for (const i of items) {
    if ((i.kind === 'request' || i.kind === 'log') && !badOf(i)) run.push(i)
    else {
      end()
      out.push(i)
    }
  }
  end()
  return out
}
