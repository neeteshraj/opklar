import { useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from '@tanstack/react-router'
import { Fragment, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { usePeople } from '@/components/alert-lookups'
import { TimeSeries } from '@/components/chart'
import { Evidence } from '@/components/evidence'
import { BellOff, BellRing, Bug, Check, CheckCircle2, Copy, EyeOff, GitBranch, type Icon, Pencil, Play, Plus, ScrollText, Send, Siren, Trash2, UserRound } from '@/components/icons'
import { ImpactPanel } from '@/components/impact'
import { ChartSkeleton, Empty, ErrorBox, Loading, Panel, State, type Tone } from '@/components/kit'
import { useDeployMarkers, useMetric } from '@/components/metric-chart'
import { WatchPanel } from '@/components/replay-links'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { type AlertRule, api, ApiError, type Severity, useApi } from '@/lib/api'
import { chartOf, type Deployment, type Matter, mattersOf, type UptimeCheck, wordsOf } from '@/lib/attention'
import { formatTime } from '@/lib/display'
import { ago, between, clock, dayOf, hour, moment, roughly } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'
import { breachesOf, briefOf, capital, type Entry, type Incident, isCheck, nameOf, sentenceOf, tellOf } from './incident-words'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
type Who = ReturnType<typeof usePeople>

/** How an incident stands: red or amber while it goes on, by how bad it is; green once it is over. */
export function standingOf(i: Incident, now: number, person: Who): { tone: Tone; words: string } {
  const long = roughly((i.ended ? Date.parse(i.ended) : now) - Date.parse(i.started))
  if (i.ended) return i.end_state === 'nodata' ? { tone: 'grey', words: `No data after ${long}` } : { tone: 'green', words: `Solved in ${long}` }
  return { tone: i.rule?.severity === 'critical' ? 'red' : 'amber', words: `${isCheck(i) ? 'Down' : 'Firing'} for ${long}${i.acked_by ? `, ${person(i.acked_by).first} is on it` : ''}` }
}

/** Today, Yesterday, then the day itself. */
export const dayName = (t: string, now = Date.now()) => (dayOf(t) === dayOf(now) ? 'Today' : dayOf(t) === dayOf(now - 24 * HOUR) ? 'Yesterday' : formatTime(new Date(t), { weekday: 'long', month: 'long', day: 'numeric' }))

/** One incident: what is wrong, what happened in which order, why, to whom, and what we make of it. */
export function IncidentPage() {
  const { id } = useParams({ from: '/incidents/$id' })
  const path = `/v1/incidents/${encodeURIComponent(id)}`
  const found = useApi<{ incident: Incident; timeline: Entry[] }>(path, {}, { refetchInterval: 30_000 })
  if (found.data && !found.isPlaceholderData) return <Story key={id} path={path} {...found.data} now={found.dataUpdatedAt} error={found.error} />
  return (
    <>
      <PageBar title="Incident" />
      <div className="page">
        {!found.error ? (
          <Loading rows={8} />
        ) : found.error instanceof ApiError && found.error.status === 404 ? (
          <Empty icon={<Siren />} title="No incident with this address">
            <p>Its alert or check may have been deleted, or it is older than what is kept.</p>
            <Button asChild variant="outline" size="sm" className="mt-4"><Link to="/incidents">All incidents</Link></Button>
          </Empty>
        ) : (
          <ErrorBox error={found.error} />
        )}
      </div>
    </>
  )
}

function Story({ path, incident: i, timeline, now, error }: { path: string; incident: Incident; timeline: Entry[]; now: number; error: unknown }) {
  const { rule } = i
  const check = isCheck(i)
  const open = !i.ended
  const began = Date.parse(i.started)
  const person = usePeople()
  const canWrite = useCan('alerts:write')
  const queryClient = useQueryClient()
  // From an hour before it began to a quarter of an hour after its end.
  const range = { from: began - HOUR, to: Math.min(now, (i.ended ? Date.parse(i.ended) : now) + 15 * MINUTE) }
  // The examples stay the same ones while somebody reads.
  // biome-ignore lint/correctness/useExhaustiveDependencies: moves only when the incident ends.
  const still = useMemo(() => range, [i.ended])
  const alerts = useApi<{ rules: AlertRule[] }>(open && rule && !check ? '/v1/alerts' : null)
  const checks = useApi<{ checks: UptimeCheck[] }>(open && rule && check ? '/v1/uptime' : null)
  const deployments = useApi<{ deployments: Deployment[] }>('/v1/deployments', { from: iso(range.from), to: iso(range.to) }, { staleTime: MINUTE })
  const matter = rule ? matterOf(i, rule, alerts.data?.rules.find((r) => r.id === rule.id), checks.data?.checks.find((c) => c.id === rule.id), deployments.data?.deployments ?? []) : undefined

  const name = nameOf(rule, i.rule_id)
  const { tone, words } = standingOf(i, now, person)
  // The deployment that made it worse is worth more than the limit it broke.
  const cause = matter?.deployment?.verdict?.verdict === 'worse' ? wordsOf(matter).sentence : name
  const sentence = check ? briefOf(i) : cause === name ? sentenceOf(i.last, !open) : cause
  const took = timeline.find((e) => e.kind === 'action' && e.text === 'acknowledged it')
  const taken = took ? `${capital(person(took.actor ?? '').first)} took it after ${roughly(Date.parse(took.at) - began)}` : i.acked_by ? '' : open ? 'Nobody is on it yet' : 'Nobody took it'
  const span = i.ended ? `from ${between(i.started, i.ended)}` : `since ${moment(i.started)}`
  const refresh = () => queryClient.invalidateQueries({ queryKey: [path] })
  const ack = () =>
    api(check ? `/v1/uptime/${rule!.id}/ack` : `/v1/alerts/${rule!.id}/ack`, {}, { method: 'PUT' }).then(
      () => (toast.success('You are on it: nobody else is called'), refresh(), queryClient.invalidateQueries({ queryKey: [check ? '/v1/uptime' : '/v1/alerts'] })),
      (e: Error) => toast.error(e.message),
    )
  const q = rule?.query
  return (
    <>
      <PageBar title={<span className="line-clamp-2 [overflow-wrap:anywhere] whitespace-normal">{name}</span>} state={<State tone={tone}>{words}</State>}>
        {open && rule && !i.acked_by && canWrite && <Button size="sm" onClick={ack}>I'm on it</Button>}
        {rule && <Button asChild variant="outline" size="sm">{check ? <Link to="/uptime/$id" params={{ id: rule.id }}>Open the check</Link> : <Link to="/alerts/$id" params={{ id: rule.id }} search={{}}>Open the alert</Link>}</Button>}
      </PageBar>
      <div className="page @container">
        {!!error && <ErrorBox error={error} />}
        <section aria-label="What happened" className="grid grid-cols-[minmax(0,1fr)] gap-6">
          <header className="grid gap-1.5">
            <h2 className="max-w-[44ch] text-2xl font-semibold tracking-[-0.025em] text-balance">{sentence}</h2>
            <p className="text-muted-foreground">
              {[capital(rule ? `${rule.severity}, ${span}` : span), taken].filter(Boolean).join('. ')}.
            </p>
          </header>
          <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-9', matter && '@4xl:grid-cols-2')}>
            <Timeline path={path} entries={timeline} incident={i} person={person} canWrite={canWrite} onAdded={refresh} />
            {matter && <div className="self-start @max-4xl:-order-1 @4xl:sticky @4xl:top-24"><Picture matter={matter} range={range} incident={i} /></div>}
          </div>
        </section>
        {matter && (
          // There only when there is something to see: the tiles, or their places while they load.
          <Panel title="Why it happened" className="hidden has-[a]:block has-[a:only-child]:max-w-[26rem] has-[.placeholder]:block"><Evidence matter={matter} window={still} /></Panel>
        )}
        {q && matter?.service && q.source !== 'replays' && (
          // What made it fire came before it did, by up to the time the alert looks back.
          <ImpactPanel from={iso(began - (rule.condition?.window_minutes ?? 10) * MINUTE)} to={iso(i.ended ? Date.parse(i.ended) : now)} services={[matter.service]} fingerprint={q.source === 'exceptions' ? q.fingerprint : undefined} note={`By failed requests to ${matter.service}`} />
        )}
        <WatchPanel path={`${path}/replays`} />
        <Review path={`${path}/review`} editable={canWrite} person={person} />
      </div>
    </>
  )
}

/** The incident as a matter like those of the overview, as it stood while it went on. */
function matterOf(i: Incident, rule: NonNullable<Incident['rule']>, alert: AlertRule | undefined, check: UptimeCheck | undefined, deployments: Deployment[]): Matter | undefined {
  const { query, condition } = rule
  const state = alert?.state?.state === 'firing' ? alert.state : { value: null, breaches: query ? breachesOf(i.last, query) : [], message: i.last, evaluated_at: i.started }
  const severity = rule.severity as Severity
  return mattersOf({
    rules: query && condition ? [{ id: rule.id, name: rule.name, description: '', enabled: true, severity, query, condition, channels: [], silenced_until: null, state: { ...state, state: 'firing', since: i.started } }] : [],
    checks: isCheck(i) ? [{ id: rule.id, name: rule.name, url: check?.url ?? '', enabled: true, severity, state: { ...check?.state, locations: several(check?.state.locations), status: 'down', since: i.started } }] : [],
    slos: [],
    groups: [],
    // What went out after it began is no reason for it.
    deployments: deployments.filter((d) => Date.parse(d.at) < Date.parse(i.started) + 5 * MINUTE),
  }).find((m) => m.id === rule.id)
}

/** Where it was asked from tells something once there are two places to compare. */
const several = <T extends object>(places: T | undefined) => (Object.keys(places ?? {}).length > 1 ? places : undefined)

const keyOf = (labels: Record<string, string>) => JSON.stringify(Object.entries(labels).sort())
/** What the alert watches, with its limit, the deployments, and when it began and ended. */
function Picture({ matter, range, incident: i }: { matter: Matter; range: { from: number; to: number }; incident: Incident }) {
  const chart = chartOf(matter)
  const m = useMetric(chart.query, range)
  const deploys = useDeployMarkers(range, matter.service ? [matter.service] : undefined, !!matter.service)
  if (m.result.isLoading) return <ChartSkeleton height={260} />
  if (!m.series.length) return <ErrorBox error={m.result.error} />
  // Of the many things an alert may watch, only those that broke it.
  const broke = (matter.alert?.state?.breaches ?? []).map((b) => keyOf(b.labels))
  const those = m.series.filter((s) => broke.includes(keyOf(s.labels)))
  const series = (those.length ? those : m.series).slice(0, 6).map((s) => (matter.check ? { ...s, color: 'var(--red)' } : s))
  const one = series.length === 1 && Object.values(series[0]!.labels).join(', ')
  const [began, ended] = [Date.parse(i.started), i.ended ? Date.parse(i.ended) : Number.NaN]
  // Two lines close beside each other would read as one.
  const markers = [...deploys, { at: began / 1000, label: 'began', bad: true }, ...(ended - began > (range.to - range.from) / 20 ? [{ at: ended / 1000, label: 'over' }] : [])]
  return (
    // It often begins soon after a deployment: that line must not cross the name of the version.
    <div className="[&_[aria-hidden]>span]:z-1">
      <TimeSeries times={m.times} series={series} label={`${chart.label}${one ? `, ${one}` : ''}`} quiet height={260} bars={chart.bars} format={(v) => m.format(v)} limit={chart.limit} markers={markers} />
    </div>
  )
}

const ICON: Record<Exclude<Entry['kind'], 'action'>, Icon> = { fired: Siren, grew: Siren, resolved: CheckCircle2, nodata: EyeOff, deploy: GitBranch, exception: Bug, note: ScrollText }
const DONE: [RegExp, Icon][] = [[/^acknowledged/, Check], [/^silenced/, BellOff], [/^ended/, BellRing], [/^sent/, Send], [/^ran/, Play], [/^changed/, Pencil], [/^deleted/, Trash2]]
const iconOf = (e: Entry) => (e.kind === 'action' ? (DONE.find(([says]) => says.test(e.text))?.[1] ?? UserRound) : ICON[e.kind])
const LINE = 'grid grid-cols-[2.75rem_1rem_minmax(0,1fr)] gap-x-4'

/** Everything around it in the order it happened, and at its end the place to write down what one found. */
function Timeline({ path, entries, incident, person, canWrite, onAdded }: { path: string; entries: Entry[]; incident: Incident; person: Who; canWrite: boolean; onAdded: () => Promise<void> }) {
  const queryClient = useQueryClient()
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const add = async () => {
    if (!note.trim() || saving) return
    setSaving(true)
    try {
      await api(`${path}/notes`, {}, { method: 'POST', body: { text: note } })
      setNote('')
      // A review that nobody has saved yet is drafted from the timeline.
      await Promise.all([onAdded(), queryClient.invalidateQueries({ queryKey: [`${path}/review`] })])
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <ol aria-label="Timeline" className="min-w-0 divide-y">
      {entries.map((e, k) => {
        const { name, words, detail } = tellOf(e, incident, (who) => person(who).name)
        const Glyph = iconOf(e)
        const before = entries[k - 1]
        const bold = 'font-semibold text-foreground'
        const old = Date.now() - Date.parse(e.at) > 6 * 24 * HOUR
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: two entries can share a time and text; their order is fixed.
          <Fragment key={k}>
            {dayOf(e.at) !== dayOf(before?.at ?? Date.now()) && <li className="py-2 text-sm font-semibold">{dayName(e.at)}</li>}
            <li className={cn(LINE, 'py-3 text-muted-foreground [overflow-wrap:anywhere]')}>
              <time dateTime={e.at} title={clock(e.at)} className="num">{hour(e.at)}</time>
              <Glyph className="mt-0.5 text-foreground" />
              <div className={cn('min-w-0', e.kind === 'note' && 'whitespace-pre-wrap text-foreground')}>
                {e.link?.fingerprint ? (
                  <Link to="/exceptions/$fingerprint" params={{ fingerprint: e.link.fingerprint }} search={{}} className={cn(bold, 'hover:underline')}>{name}</Link>
                ) : e.link?.service ? (
                  // That page shows the last seven days unless it is told otherwise.
                  <Link to="/deployments" search={{ service: e.link.service, ...(old && { from: iso(Date.parse(e.at) - 24 * HOUR), to: iso(Date.parse(e.at) + 24 * HOUR) }) }} className={cn(bold, 'hover:underline')}>{name}</Link>
                ) : (
                  <span className={bold}>{name}{e.kind === 'note' && ':'}</span>
                )}{' '}
                {words}
                {detail && <div>{detail}</div>}
              </div>
            </li>
          </Fragment>
        )
      })}
      {canWrite && (
        <li className={cn(LINE, 'py-2')}>
          <Pencil className="col-start-2 mt-2 text-muted-foreground" />
          <div className="grid justify-items-start gap-2">
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && add()}
              placeholder="Write down what you found, tried, or what fixed it"
              aria-label="Note"
              className={OPEN}
              maxLength={4000}
            />
            {note.trim() && <Button variant="outline" size="sm" disabled={saving} onClick={add}>{saving ? 'Adding…' : 'Add note'}</Button>}
          </div>
        </li>
      )}
    </ol>
  )
}

type Doc = { summary: string; root_cause: string; went_well: string; went_badly: string; actions: { text: string; owner: string; done: boolean }[] }
type Saved = { saved: boolean; updated_at: string | null; author: string | null; review: Doc; markdown: string }

const PARTS: [key: keyof Omit<Doc, 'actions'>, name: string, asks: string][] = [
  ['summary', 'Summary', 'What happened, for someone who was not there'],
  ['root_cause', 'Root cause', 'Why it happened'],
  ['went_well', 'What went well', 'What helped'],
  ['went_badly', 'What went badly', 'What was late, missing or in the way'],
]
/** Text that lies on the page like the rest of it; its edge shows once one enters it. */
const OPEN = '-mx-[13px] min-h-0 w-[calc(100%+26px)] resize-none border-transparent bg-transparent py-1.5'

/** The review, a document one writes in: drafted from the timeline, finished by the team, taken elsewhere as Markdown. */
function Review({ path, editable, person }: { path: string; editable: boolean; person: Who }) {
  const { data, error } = useApi<Saved>(path)
  const queryClient = useQueryClient()
  // Only what somebody changed: a new answer of the server never takes the place of their words.
  const [mine, setMine] = useState<Doc | null>(null)
  const [saving, setSaving] = useState(false)
  if (!data) return error ? <Panel title="Review"><ErrorBox error={error} /></Panel> : null
  const doc = mine ?? data.review
  const dirty = !!mine && JSON.stringify(mine) !== JSON.stringify(data.review)
  const save = async () => {
    setSaving(true)
    try {
      await api<Saved>(path, {}, { method: 'PUT', body: { ...doc, actions: doc.actions.filter((a) => a.text.trim()) } })
      await Promise.all([queryClient.invalidateQueries({ queryKey: [path] }), queryClient.invalidateQueries({ queryKey: ['/v1/incidents/actions'] })])
      setMine(null)
      toast.success('Review saved')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const copy = async () => {
    await navigator.clipboard.writeText(data.markdown)
    toast.success(dirty ? 'Copied as last saved: save to include your changes' : 'Copied as Markdown')
  }
  const setAction = (k: number, change: Partial<Doc['actions'][number]>) => setMine({ ...doc, actions: doc.actions.map((a, n) => (n === k ? { ...a, ...change } : a)) })
  return (
    <section aria-label="Review" className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div>
          <h2 className="text-lg font-semibold tracking-[-0.012em]">Review</h2>
          <p className="text-muted-foreground">{data.saved ? `Saved by ${person(data.author ?? '').name} ${ago(data.updated_at!)}` : 'A draft from the timeline, not saved yet'}</p>
        </div>
        <Button variant="outline" size="sm" onClick={copy}><Copy /> Copy as Markdown</Button>
      </header>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-7 @4xl:grid-cols-2">
        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
          {PARTS.map(([key, name, asks]) =>
            editable ? (
              <label key={key} className="grid gap-1">
                <span className="font-semibold">{name}</span>
                <Textarea value={doc[key]} onChange={(e) => setMine({ ...doc, [key]: e.target.value })} placeholder={asks} maxLength={20_000} className={OPEN} />
              </label>
            ) : (
              doc[key] && <div key={key} className="grid gap-1"><h3 className="font-semibold">{name}</h3><p className="whitespace-pre-wrap">{doc[key]}</p></div>
            ),
          )}
        </div>
        {(editable || doc.actions.length > 0) && (
          <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-1.5">
            <h3 className="font-semibold">Action items</h3>
            {doc.actions.map((a, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: action items have no id; their order is their identity while editing.
              <div key={k} className="group grid grid-cols-[18px_minmax(0,1fr)_2rem] items-start gap-x-2 @xl:grid-cols-[18px_minmax(0,1fr)_6rem_2rem]">
                <Checkbox checked={a.done} disabled={!editable} onCheckedChange={(v) => setAction(k, { done: v === true })} aria-label={a.done ? 'Not done after all' : 'Done'} className="mt-[7px]" />
                {editable ? (
                  <>
                    {/* One line of a list, however long it is. */}
                    <Textarea value={a.text} onChange={(e) => setAction(k, { text: e.target.value.replace(/\n/g, ' ') })} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} placeholder="What to do" aria-label="Action" maxLength={500} className={cn(OPEN, 'mx-0 w-full px-2', a.done && 'text-muted-foreground line-through')} />
                    <Input value={a.owner} onChange={(e) => setAction(k, { owner: e.target.value })} placeholder="Who" aria-label="Owner" maxLength={200} className="h-[34px] border-transparent bg-transparent px-2 text-muted-foreground @max-xl:col-start-2 @max-xl:-mt-1.5 @max-xl:h-7" />
                    <Button variant="ghost" size="icon-sm" className="text-muted-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 @max-xl:col-start-3 @max-xl:row-start-1" onClick={() => setMine({ ...doc, actions: doc.actions.filter((_, n) => n !== k) })} aria-label="Remove this action"><Trash2 /></Button>
                  </>
                ) : (
                  <span className={cn('col-span-2 px-2 py-1.5', a.done && 'text-muted-foreground line-through')}>{a.text}{a.owner && <span className="text-muted-foreground">, {a.owner}</span>}</span>
                )}
              </div>
            ))}
            {editable && <Button variant="ghost" size="sm" className="-ml-3.5 justify-self-start text-muted-foreground" onClick={() => setMine({ ...doc, actions: [...doc.actions, { text: '', owner: '', done: false }] })}><Plus /> Add an action item</Button>}
          </div>
        )}
      </div>
      {editable && (dirty || !data.saved) && (
        // While there is something to save, the button stays in sight.
        <div className={cn('flex items-center gap-3 bg-background py-3', dirty && 'sticky bottom-0')}>
          <Button variant={dirty ? 'default' : 'outline'} size="sm" disabled={saving} onClick={save}>{saving ? 'Saving…' : data.saved ? 'Save changes' : 'Save the review'}</Button>
          {dirty && <span className="text-sm text-muted-foreground">Unsaved changes</span>}
        </div>
      )}
    </section>
  )
}
