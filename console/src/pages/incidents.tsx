import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Fragment, useState } from 'react'
import { toast } from 'sonner'
import { usePeople } from '@/components/alert-lookups'
import { BellRing, CheckCheck, ChevronDown, ChevronUp, Siren } from '@/components/icons'
import { DataTable, Empty, Lamp, Once, Segmented, State, type Tone } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { type AlertRule, type AlertSpec, api, useApi } from '@/lib/api'
import { clock, compact, duration, hour, percent, roughly, when } from '@/lib/format'
import { queryFormat } from '@/lib/query'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'
import { dayName, standingOf } from './incident'
import { briefOf, capital, type Incident, nameOf } from './incident-words'

export { IncidentPage } from './incident'

export function IncidentsPage() {
  const { view } = useSearch({ from: '/incidents' })
  return view === 'actions' ? <ActionItems /> : view === 'noise' ? <Noise /> : <IncidentList />
}

/** What happened, what is left to do about it, and which alerts cry wolf. */
function Views() {
  const { view } = useSearch({ from: '/incidents' })
  const navigate = useNavigate({ from: '/incidents' })
  const left = useApi<{ actions: ActionItem[] }>('/v1/incidents/actions', { status: 'open' }).data?.actions.length
  return (
    <Segmented
      label="View"
      value={view ?? 'incidents'}
      onChange={(v) => navigate({ search: (s) => ({ ...s, view: v === 'incidents' ? undefined : v }) })}
      options={[
        { value: 'incidents', label: 'Incidents' },
        { value: 'actions', label: <>Action items {!!left && <span className="num font-normal">{left}</span>}</> },
        { value: 'noise', label: 'Noise' },
      ]}
    />
  )
}

const RANK: Record<string, number> = { critical: 0, warning: 2 }
/** What goes on comes first: the worst at the top, and there what nobody has taken. */
const urgency = (i: Incident) => (i.ended ? 9 : (RANK[i.rule?.severity ?? ''] ?? 4) + (i.acked_by ? 1 : 0))
const lasted = (i: Incident) => (i.ended ? Date.parse(i.ended) : Date.now()) - Date.parse(i.started)

function IncidentList() {
  const range = useTimeRange('7d', '90d')
  const list = useApi<{ incidents: Incident[] }>('/v1/incidents', { from: iso(range.from), to: iso(range.to) }, { refetchInterval: 30_000 })
  const all = list.data?.incidents ?? []
  const open = all.filter((i) => !i.ended)
  const free = open.filter((i) => !i.acked_by).length
  const state: { tone: Tone; words: string } = open.length
    ? { tone: open.some((i) => i.rule?.severity === 'critical' && !i.acked_by) ? 'red' : 'amber', words: `${open.length} going on, ${free === 0 ? 'all taken' : free === open.length ? 'nobody is on it' : `${free} not taken`}` }
    : { tone: 'green', words: 'Nothing is going on' }
  return (
    <>
      <PageBar title="Incidents" state={list.data && <State tone={state.tone}>{state.words}</State>}>
        <TimeRangePicker fallback="7d" max="90d" />
      </PageBar>
      <div className="page gap-6 @container">
        <Views />
        <Once of={[list]} rows={8}>
          {all.length ? (
            <Days incidents={all} />
          ) : (
            <Empty icon={<Siren />} title="No incidents in this time">
              <p>One begins when an alert fires or an uptime check goes down, and it keeps what happened around it.</p>
              <div className="mt-4 flex justify-center gap-2">
                <Button asChild variant="outline" size="sm"><Link to="/alerts">Alerts</Link></Button>
                <Button asChild variant="outline" size="sm"><Link to="/uptime">Uptime</Link></Button>
              </div>
            </Empty>
          )}
        </Once>
      </div>
    </>
  )
}

/** What goes on, then day by day what is over; or all of them by how long they lasted. */
function Days({ incidents }: { incidents: Incident[] }) {
  const navigate = useNavigate()
  const person = usePeople()
  const [sort, setSort] = useState<{ key: 'began' | 'lasted'; desc: boolean }>({ key: 'began', desc: true })
  const by = (a: Incident, b: Incident) => (sort.key === 'began' ? Date.parse(a.started) - Date.parse(b.started) : lasted(a) - lasted(b)) * (sort.desc ? -1 : 1)
  const groups = new Map<string, Incident[]>()
  for (const i of [...incidents].sort((a, b) => (sort.key === 'began' ? urgency(a) - urgency(b) : 0) || by(a, b))) {
    const name = sort.key === 'lasted' ? '' : i.ended ? dayName(i.started) : 'Going on'
    groups.set(name, [...(groups.get(name) ?? []), i])
  }
  const header = (key: typeof sort.key, name: string, className?: string) => (
    <th className={cn('text-right', className)} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
      <button type="button" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : true }))} className={cn('inline-flex items-center gap-1 hover:text-foreground', sort.key === key && 'font-medium text-foreground')}>
        {name}
        {sort.key === key && (sort.desc ? <ChevronDown className="size-3" /> : <ChevronUp className="size-3" />)}
      </button>
    </th>
  )
  return (
    <div className="-mx-3">
      <table className="cells">
        <thead>
          <tr>
            <th>Incident</th>
            <th className="@max-3xl:hidden">Severity</th>
            <th className="@max-3xl:hidden">State</th>
            {header('began', 'Began', '@max-3xl:hidden')}
            {header('lasted', 'Lasted')}
          </tr>
        </thead>
        <tbody>
          {[...groups].map(([name, rows]) => (
            <Fragment key={name}>
              {name && <tr><th colSpan={5} scope="rowgroup" className="h-14 pb-2 align-bottom text-base font-semibold text-foreground">{name}</th></tr>}
              {rows.map((i) => {
                const { tone, words } = standingOf(i, Date.now(), person)
                const to = () => navigate({ to: '/incidents/$id', params: { id: i.id } })
                const taken = i.acked_by && `${person(i.acked_by).first} is on it`
                const stands = i.ended ? words.split(' ')[0] === 'Solved' ? 'Solved' : 'No data any more' : taken ? capital(taken) : 'Nobody is on it'
                return (
                  <tr key={i.id} tabIndex={0} onClick={to} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && to()}>
                    <td className="w-full max-w-0">
                      <span className="flex gap-3 py-2">
                        <Lamp tone={tone} says={words} className="mt-[5.5px]" />
                        <span className="min-w-0">
                          <span className="block truncate font-semibold">{nameOf(i.rule, i.rule_id)}</span>
                          <span className="block truncate font-normal text-muted-foreground" title={i.last}>
                            <span className="@3xl:hidden">{hour(i.started)}, {taken || stands.toLowerCase()}</span>
                            <span className="@max-3xl:hidden">{briefOf(i)}</span>
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="@max-3xl:hidden">{i.rule?.severity}</td>
                    <td className={cn('whitespace-nowrap @max-3xl:hidden', !i.ended && !i.acked_by && 'text-foreground')}>{stands}</td>
                    <td className="num text-right whitespace-nowrap @max-3xl:hidden" title={clock(i.started)}>{sort.key === 'lasted' || (!i.ended && dayName(i.started) !== 'Today') ? `${when(i.started)}` : hour(i.started)}</td>
                    <td className="num text-right whitespace-nowrap">{i.ended ? (lasted(i) < 60_000 ? roughly : duration)(lasted(i)) : `${roughly(lasted(i))} so far`}</td>
                  </tr>
                )
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type ActionItem = { text: string; owner: string; done: boolean; index: number; incident: string; started: string; rule: { name: string; severity: string } | null }

/** What the team said it would do in its reviews, as a list to tick off. */
function ActionItems() {
  const { status = 'open' } = useSearch({ from: '/incidents' })
  const navigate = useNavigate({ from: '/incidents' })
  const list = useApi<{ actions: ActionItem[] }>('/v1/incidents/actions', { status })
  const left = useApi<{ actions: ActionItem[] }>('/v1/incidents/actions', { status: 'open' }).data?.actions.length
  const canWrite = useCan('alerts:write')
  const queryClient = useQueryClient()
  const toggle = async (a: ActionItem, done: boolean) => {
    try {
      await api(`/v1/incidents/${encodeURIComponent(a.incident)}/review/actions/${a.index}`, {}, { method: 'PUT', body: { done } })
      await queryClient.invalidateQueries({ queryKey: ['/v1/incidents/actions'] })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  return (
    <>
      <PageBar title="Incidents" state={left !== undefined && (left ? `${left} left to do` : <State tone="green">Nothing left to do</State>)} />
      <div className="page gap-6">
        <div className="flex flex-wrap items-center gap-2">
          <Views />
          <Segmented
            label="Which action items"
            value={status}
            onChange={(v) => navigate({ search: (s) => ({ ...s, status: v === 'open' ? undefined : v }) })}
            options={[
              { value: 'open', label: 'To do' },
              { value: 'done', label: 'Done' },
              { value: 'all', label: 'All' },
            ]}
          />
        </div>
        <Once of={[list]}>
          <DataTable
            rows={list.data?.actions ?? []}
            rowKey={(a) => `${a.incident}/${a.index}`}
            empty={
              <Empty icon={<CheckCheck />} title={status === 'open' ? 'Nothing left to do' : status === 'done' ? 'Nothing done yet' : 'No action items yet'}>
                They are written in the review at the end of each incident, and come together here.
              </Empty>
            }
            columns={[
              {
                key: 'text',
                header: 'What to do',
                cell: (a) => (
                  <span className="flex gap-3 py-2.5 whitespace-normal">
                    <Checkbox id={`${a.incident}/${a.index}`} checked={a.done} disabled={!canWrite} onCheckedChange={(v) => toggle(a, v === true)} className="mt-px" />
                    <span className="min-w-0">
                      <label htmlFor={`${a.incident}/${a.index}`} className={cn('block', a.done && 'font-normal text-muted-foreground line-through')}>{a.text}</label>
                      <span className="font-normal text-muted-foreground">after <Link to="/incidents/$id" params={{ id: a.incident }} className="hover:text-foreground hover:underline">{nameOf(a.rule, a.incident)}</Link></span>
                    </span>
                  </span>
                ),
              },
              { key: 'owner', header: 'Who', width: '16%', cell: (a) => a.owner || 'Nobody yet', sort: (a) => a.owner },
              { key: 'when', header: 'Began', align: 'right', cell: (a) => <span title={clock(a.started)}>{when(a.started)}</span>, sort: (a) => a.started },
            ]}
          />
        </Once>
      </div>
    </>
  )
}

type NoiseRow = {
  rule_id: string
  rule: { id: string; name: string; severity: string; enabled: boolean }
  incidents: number
  short: number
  median_minutes: number | null
  acted_share: number
  firing_share: number
  verdict: 'flapping' | 'ignored' | 'always' | 'noisy' | 'changed' | 'fine'
  suggestion: string
  change: { window_minutes?: number; reduce?: 'avg'; threshold?: number; severity?: 'info'; enabled?: false } | null
}
const VERDICT: Record<NoiseRow['verdict'], { words: string; tone: Tone }> = {
  always: { words: 'Fires all the time', tone: 'amber' },
  flapping: { words: 'Comes and goes', tone: 'amber' },
  ignored: { words: 'Nobody minds it', tone: 'amber' },
  noisy: { words: 'Fires often', tone: 'amber' },
  changed: { words: 'Changed since', tone: 'grey' },
  fine: { words: 'Nothing to change', tone: 'green' },
}

/** Which alerts are noise: they fire all the time, come and go, or fire and nobody does anything; and what to change. */
function Noise() {
  const search = useSearch({ from: '/incidents' })
  const navigate = useNavigate({ from: '/incidents' })
  const days = [7, 30, 90].includes(search.days ?? 0) ? search.days! : 30
  const report = useApi<{ rules: NoiseRow[] }>('/v1/incidents/noise', { days })
  const rows = report.data?.rules ?? []
  const loud = rows.filter((r) => VERDICT[r.verdict].tone === 'amber').length
  const canWrite = useCan('alerts:write')
  const [applying, setApplying] = useState<NoiseRow | null>(null)
  const fired = (r: NoiseRow, value: string) => (r.incidents ? value : '–')
  return (
    <>
      <PageBar title="Incidents" state={rows.length > 0 && <State tone={loud ? 'amber' : 'green'}>{loud ? `${loud} of ${rows.length} alerts could be quieter` : 'No alert is noise'}</State>} />
      <div className="page gap-6">
        <div className="flex flex-wrap items-center gap-2">
          <Views />
          <Segmented
            label="Period"
            value={String(days)}
            onChange={(v) => navigate({ search: (s) => ({ ...s, days: v === '30' ? undefined : Number(v) }) })}
            options={[
              { value: '7', label: '7 days' },
              { value: '30', label: '30 days' },
              { value: '90', label: '90 days' },
            ]}
          />
        </div>
        <Once of={[report]} rows={8}>
          <DataTable
            rows={rows}
            rowKey={(r) => r.rule_id}
            empty={<Empty icon={<BellRing />} title="No alerts yet">Once some have fired, this says which of them nobody needed to hear.</Empty>}
            columns={[
              {
                key: 'rule',
                header: 'Alert',
                cell: (r) => (
                  <span className="flex min-w-52 gap-3 py-2 whitespace-normal">
                    <Lamp tone={r.incidents ? VERDICT[r.verdict].tone : 'grey'} className="mt-[5.5px]" />
                    <span className="grid min-w-0 justify-items-start gap-0.5">
                      <Link to="/alerts/$id" params={{ id: r.rule.id }} search={{}} className="font-semibold hover:underline">{r.rule.name}</Link>
                      {r.verdict !== 'fine' && <span className="max-w-[72ch] font-normal text-pretty text-muted-foreground">{r.suggestion}</span>}
                      {canWrite && r.change && <Button variant="outline" size="sm" className="mt-1.5 mb-1" onClick={() => setApplying(r)}>Apply this</Button>}
                    </span>
                  </span>
                ),
              },
              { key: 'verdict', header: 'Verdict', cell: (r) => (r.rule.enabled ? (r.incidents ? VERDICT[r.verdict].words : 'Did not fire') : 'Switched off') },
              { key: 'incidents', header: 'Fired', align: 'right', cell: (r) => (r.incidents ? compact(r.incidents) : '–'), sort: (r) => r.incidents },
              { key: 'short', header: 'Under 10 min', align: 'right', cell: (r) => fired(r, compact(r.short)), sort: (r) => r.short },
              { key: 'median', header: 'Usually lasts', align: 'right', cell: (r) => (r.median_minutes === null ? '–' : duration(r.median_minutes * 60_000)), sort: (r) => r.median_minutes ?? -1 },
              { key: 'acted', header: <span title="Of its incidents, those somebody took, wrote about or reviewed">Acted on</span>, align: 'right', cell: (r) => fired(r, percent(r.acted_share)), sort: (r) => r.acted_share },
              { key: 'firing', header: 'Time firing', align: 'right', cell: (r) => fired(r, percent(r.firing_share)), sort: (r) => r.firing_share },
            ]}
          />
        </Once>
      </div>
      {applying && <ApplyChange row={applying} onClose={() => setApplying(null)} />}
    </>
  )
}

type Backtest = { days: number; firings: number; short: number; firing_share: number }
const BACKTEST_DAYS = 14
const REDUCE: Record<string, string> = { avg: 'average', max: 'highest value', min: 'lowest value', last: 'latest value', sum: 'total' }
const times = (n: number) => (n === 1 ? 'once' : n ? `${compact(n)} times` : 'never')

/** The rule as saved, without what the server adds to it. */
const specOf = ({ id: _, state: _s, silenced_until: _u, window: _w, events: _e, ...spec }: AlertRule & { events?: unknown }): AlertSpec => spec

/** A suggestion, applied: what changes, and how often the alert would have fired before and after. */
function ApplyChange({ row, onClose }: { row: NoiseRow; onClose: () => void }) {
  const rule = useApi<AlertRule>(`/v1/alerts/${row.rule_id}`)
  const queryClient = useQueryClient()
  const [saving, setSaving] = useState(false)
  const current = rule.data && specOf(rule.data)
  const { severity, enabled, ...limits } = row.change!
  const judged = current?.condition.type === 'threshold' && Object.keys(limits).length > 0
  const next: AlertSpec | undefined = current && {
    ...current,
    ...(severity && { severity }),
    ...(enabled === false && { enabled }),
    condition: current.condition.type === 'threshold' ? { ...current.condition, ...limits } : current.condition,
  }
  const trial = useQuery({
    queryKey: ['noise trial', row.rule_id, row.change],
    enabled: judged,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: () => Promise.all([current!, next!].map((spec) => api<Backtest>('/v1/alerts/backtest', {}, { method: 'POST', body: { rule: spec, days: BACKTEST_DAYS } }))),
  })
  const changes: [name: string, now: string, then: string][] = []
  if (current && next) {
    const [a, b] = [current.condition, next.condition]
    if (a.type === 'threshold' && b.type === 'threshold') {
      const print = queryFormat(current.query)
      if (a.window_minutes !== b.window_minutes) changes.push(['Judged over', duration(a.window_minutes * 60_000), duration(b.window_minutes * 60_000)])
      if (a.reduce !== b.reduce) changes.push(['By its', REDUCE[a.reduce] ?? a.reduce, REDUCE[b.reduce] ?? b.reduce])
      if (a.threshold !== b.threshold) changes.push([`Fires ${a.op}`, print(a.threshold), print(b.threshold)])
    }
    if (current.severity !== next.severity) changes.push(['Severity', current.severity ?? 'warning', next.severity ?? 'warning'])
    if (current.enabled && !next.enabled) changes.push(['Checked', 'yes', 'no, switched off'])
  }
  const [before, after] = trial.data ?? []
  const save = async () => {
    if (!next) return
    setSaving(true)
    try {
      await api(`/v1/alerts/${row.rule_id}`, {}, { method: 'PUT', body: next })
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['/v1/incidents/noise'] }), queryClient.invalidateQueries({ queryKey: ['/v1/alerts'] })])
      toast.success(`${row.rule.name} changed`)
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const pending = <span className="placeholder inline-block h-3 w-16 rounded-full align-middle" />
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Change “{row.rule.name}”</DialogTitle>
          <DialogDescription>{row.suggestion}</DialogDescription>
        </DialogHeader>
        <Once of={[rule]} rows={2}>
          <div className="-mx-3">
            <table className="cells num">
              <thead><tr><th><span className="sr-only">What</span></th><th>Now</th><th>Then</th></tr></thead>
              <tbody>
                {changes.map(([name, now, then]) => <tr key={name}><td>{name}</td><td>{now}</td><td className="font-medium text-foreground">{then}</td></tr>)}
                {judged && !trial.error && (
                  <>
                    <tr><td>Fired in {BACKTEST_DAYS} days</td><td>{before ? times(before.firings) : pending}</td><td className="font-medium text-foreground">{after ? times(after.firings) : pending}</td></tr>
                    <tr><td>Time firing</td><td>{before ? percent(before.firing_share) : pending}</td><td className="font-medium text-foreground">{after ? percent(after.firing_share) : pending}</td></tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
          {judged && <p className="-mt-2 text-sm text-pretty text-muted-foreground">{trial.error ? 'How often it would have fired could not be worked out from its data.' : `Both played through its data of the last ${BACKTEST_DAYS} days: close to what it would have done, not exactly.`}</p>}
        </Once>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!changes.length || saving} onClick={save}>{saving ? 'Saving…' : 'Change alert'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
