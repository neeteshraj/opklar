// The page of one alert: what is wrong and the proof of it, who was hit, what the rule says, who hears of it, and its history.
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { type ReactNode, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { addressOf } from '@/components/alert-channels'
import { AlertChart } from '@/components/alert-chart'
import { type Draft, RuleDialog } from '@/components/alert-dialog'
import { usePeople, useUnits } from '@/components/alert-lookups'
import { and, capital, hasNoData, isFiring, or, printOf, type Print, quietUntil, ruleWords, standOf, storyOf, subject, wrongWords } from '@/components/alert-words'
import { Avatar } from '@/components/avatar'
import { confirmed } from '@/components/confirm'
import { Evidence } from '@/components/evidence'
import { ChangeList } from '@/components/history'
import { BellOff, BellRing, Copy, MoreHorizontal, Pencil, Play, Power, Send, Trash2 } from '@/components/icons'
import { ImpactPanel } from '@/components/impact'
import { ChartSkeleton, DataTable, Empty, ErrorBox, Lamp, Loading, Once, Panel, State } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { TimeRangePicker, useTimeRange } from '@/components/time-range'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { type AlertEvent, type AlertRule, type AlertState, api, ApiError, type ExceptionDetail, type PanelQuery, useApi } from '@/lib/api'
import { chartOf, type Deployment, type Matter, mattersOf, wordsOf } from '@/lib/attention'
import { ago, between, clock, moment, roughly, until } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso, type TimeSearch } from '@/lib/time'
import { aboutOf, type Oncall, routesFor } from './oncall-shifts'

type Rule = AlertRule & { events: AlertEvent[] }
const MINUTE = 60_000
const DAY = 86_400_000
const SILENCES = [[60, '1 hour'], [240, '4 hours'], [1440, '1 day'], [10_080, '1 week']] as const

export function AlertPage() {
  const { id } = useParams({ from: '/alerts/$id' })
  const rule = useApi<Rule>(`/v1/alerts/${id}`, {}, { refetchInterval: 15_000 })
  if (rule.data) return <Page key={rule.data.id} r={rule.data} />
  return (
    <>
      <PageBar title="Alert" />
      <div className="page">
        {rule.error instanceof ApiError && rule.error.status === 404 ? (
          <Empty icon={<BellRing />} title="No alert with this address">
            <p>It may have been deleted.</p>
            <Button asChild variant="outline" size="sm" className="mt-4"><Link to="/alerts">All alerts</Link></Button>
          </Empty>
        ) : rule.error ? (
          <ErrorBox error={rule.error} />
        ) : (
          <Loading rows={8} />
        )}
      </div>
    </>
  )
}

function Page({ r }: { r: Rule }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const range = useTimeRange('6h')
  const canEdit = useCan('alerts:write')
  const print = printOf(r.query, useUnits()(r.query))
  const [editing, setEditing] = useState<{ draft: Draft; id?: string }>()
  const path = `/v1/alerts/${r.id}`
  const { id, state, silenced_until, window: _, events, ...spec } = r
  const firing = isFiring(r)
  const stand = standOf(r)
  const quiet = quietUntil(r)

  const refresh = () => Promise.all([path, '/v1/alerts'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })))
  const failed = (e: Error) => void toast.error(e.message)
  const silence = (minutes: number | null) => api(`${path}/silence`, {}, minutes === null ? { method: 'DELETE' } : { method: 'PUT', body: { minutes } }).then(refresh, failed)
  const toggle = () => api(path, {}, { method: 'PUT', body: { ...spec, enabled: !r.enabled } }).then(refresh, failed)
  const sendTest = async () => {
    if (!r.channels.length) return toast.error('Add a channel first: email, chat or a pager')
    const { channels } = await api<{ channels: { type: string; ok: boolean; status?: number; error?: string }[] }>(`${path}/test`, {}, { method: 'POST' })
    for (const c of channels) c.ok ? toast.success(`Test sent to ${c.type}`) : toast.error(`${c.type}: ${c.error ?? `refused with ${c.status}`}`)
  }
  const remove = async () => {
    if (!(await confirmed({ title: `Delete “${r.name}”?`, body: 'Nobody watches this any more, and its history is no longer shown.', action: 'Delete' }))) return
    await api(path, {}, { method: 'DELETE' }).then(() => {
      void queryClient.invalidateQueries({ queryKey: ['/v1/alerts'] })
      navigate({ to: '/alerts', search: {} })
    }, failed)
  }

  return (
    <>
      <PageBar title={<span className="line-clamp-2 [overflow-wrap:anywhere] whitespace-normal">{r.name}</span>} state={<State tone={stand.tone}>{firing ? `Breaching now${quiet ? `, silenced until ${until(quiet)}` : ''}` : capital(stand.words)}</State>}>
        {canEdit && (
          <>
            {silenced_until ? (
              <Button variant="outline" size="sm" onClick={() => silence(null)} title="Tell people again from now on"><BellRing /> End the silence</Button>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="outline" size="sm"><BellOff /> Silence</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  {SILENCES.map(([minutes, long]) => <DropdownMenuItem key={minutes} onSelect={() => silence(minutes)}>For {long}</DropdownMenuItem>)}
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-pretty">It goes on watching, and tells people at the end if it still fires.</DropdownMenuLabel>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button variant="outline" size="sm" onClick={() => setEditing({ draft: spec, id })}><Pencil /> Edit</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="icon-sm" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onSelect={() => void sendTest().catch(failed)}><Send /> Send a test</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setEditing({ draft: { ...spec, name: `${r.name} (copy)`.slice(-200) } })}><Copy /> Make a copy</DropdownMenuItem>
                <DropdownMenuItem onSelect={toggle}><Power /> {r.enabled ? 'Switch off' : 'Switch on'}</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
        <TimeRangePicker fallback="6h" />
      </PageBar>
      <div className="page @container">
        {firing ? (
          <Wrong r={r} print={print} range={range} onTaken={refresh} />
        ) : (
          <section aria-label="What it watches" className="grid grid-cols-[minmax(0,1fr)] gap-4">
            {(hasNoData(r) || r.window) && <p className="max-w-[72ch] text-pretty text-muted-foreground">{hasNoData(r) && `${state!.message}. `}{r.window && <Planned window={r.window} />}</p>}
            <AlertChart query={r.query} condition={r.condition} range={range} height={280} limit={print.limit} label={capital(subject(r.query))} services={r.query.source === 'traces' ? r.query.service : undefined} />
          </section>
        )}
        {firing && r.state!.breaches.length > 1 && <Breaches r={r} print={print.value} />}
        {firing && <Affected r={r} />}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-11 @4xl:grid-cols-2">
          <Panel title="The rule" bodyClassName="grid gap-3 max-w-[62ch]">
            <p className="text-pretty">Fires for <span className="font-semibold">{ruleWords(r.query, r.condition, print.limit)}</span></p>
            {r.description && <p className="text-pretty whitespace-pre-line text-muted-foreground">{r.description}</p>}
            <p className="text-muted-foreground">Severity {r.severity ?? 'warning'}, {!r.enabled ? 'not checked while it is switched off' : `checked every minute${state ? `, last ${ago(state.evaluated_at)}` : ''}`}</p>
          </Panel>
          <Panel title="Who is told"><Told r={r} /></Panel>
        </div>
        {!firing && <Affected r={r} />}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-11 @4xl:grid-cols-2">
          <Panel title="What happened"><Story events={events} rules={[r]} /></Panel>
          {canEdit && <Panel title="Changes to the rule"><ChangeList id={id} limit={10} showName={false} /></Panel>}
        </div>
      </div>
      {editing && (
        <RuleDialog
          initial={editing.draft}
          id={editing.id}
          onClose={() => setEditing(undefined)}
          onSaved={(saved) => {
            setEditing(undefined)
            void refresh()
            if (!editing.id) navigate({ to: '/alerts/$id', params: { id: saved.id } })
          }}
        />
      )}
    </>
  )
}

/** What is wrong in one sentence, since when and who has it, its line, and what there is to see about it. */
function Wrong({ r, print, range, onTaken }: { r: Rule; print: { value: Print; limit: Print }; range: { from: number; to: number }; onTaken: () => void }) {
  const state = r.state!
  const { range: picked, from: fixed } = useSearch({ strict: false }) as TimeSearch
  const canAck = useCan('alerts:write')
  const person = usePeople()
  // A deployment just before it began is worth knowing.
  const deployments = useApi<{ deployments: Deployment[] }>('/v1/deployments', { from: iso(range.to - DAY), to: iso(range.to) }, { refetchInterval: 60_000 })
  // Unless a range is picked, far enough back to see how it was before. It stands still while one reads, so that the
  // example below stays the same one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each length of the range and each firing.
  const window = useMemo(() => {
    const before = Math.floor((Date.parse(state.since) - 0.75 * (range.to - Date.parse(state.since))) / MINUTE) * MINUTE
    return { from: picked || fixed ? range.from : Math.max(range.to - 7 * DAY, Math.min(range.from, before)), to: range.to }
  }, [range.to - range.from, picked, fixed, state.since])
  // One of what broke it stands for all: with a replay to watch, where there is one. The others are listed below.
  const one = state.breaches.find((b) => b.replay) ?? state.breaches[0]
  const only = exceptionOf(r)
  const kind = only ?? one?.labels.fingerprint
  const { data: error, isLoading } = useApi<ExceptionDetail>(kind ? `/v1/exceptions/${kind}` : null, { from: iso(window.from), to: iso(window.to) }, { staleTime: 5 * MINUTE })
  if (deployments.isLoading || isLoading) return <ChartSkeleton height={320} />
  const broke = one ? [{ ...one, labels: { ...(error && { service: error.service }), ...one.labels } }] : []
  const matter: Matter = {
    // Deployments that made another service worse are matters too, only not this one.
    ...mattersOf({ rules: [{ ...r, state: { ...state, breaches: broke } }], checks: [], slos: [], deployments: deployments.data?.deployments ?? [], groups: [] }).find((m) => m.id === r.id)!,
    error: error && { ...error, trend: error.series.map(([, n]) => n), origin_share: null },
  }
  const { sentence } = wordsOf(matter)
  const who = state.acked_at ? person(state.acked_by ?? 'Someone') : undefined
  const ack = () => api(`/v1/alerts/${r.id}/ack`, {}, { method: 'PUT' }).then(() => (toast.success('You are on it: nobody else is called'), onTaken()), (e: Error) => toast.error(e.message))
  const about: PanelQuery = only ? { source: 'exceptions', measure: 'count', fingerprint: only } : chartOf(matter).query
  return (
    <section aria-label="What is wrong" className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="grid min-w-0 flex-1 basis-80 gap-1.5">
          <h2 className="max-w-[40ch] text-2xl font-semibold tracking-[-0.025em] text-balance [overflow-wrap:anywhere]">{sentence === r.name ? wrongWords(r, print) : sentence}</h2>
          <p className="flex gap-2 text-pretty text-muted-foreground">
            <span className="flex h-5 items-center">{who ? <Avatar user={who} className="size-6 text-xs" /> : <Lamp tone={standOf(r).tone} />}</span>
            <span>Firing for {roughly(Date.now() - Date.parse(state.since))}, {who ? <span title={`Since ${moment(state.acked_at!)}`}>{who.first} is on it</span> : `nobody is on it yet${state.escalated ? ', and the next one on call was told too' : ''}`}{r.window && <>. <Planned window={r.window} /></>}</span>
          </p>
        </div>
        {!who && canAck && <Button size="sm" onClick={ack} title="Nobody else is called for it">I'm on it</Button>}
      </header>
      <AlertChart query={about} condition={r.condition} range={{ from: window.from, to: range.to }} height={260} limit={print.limit} label={capital(subject(about))} broke={state.breaches.map((b) => b.labels)} services={matter.service ? [matter.service] : undefined} quiet={r.query.source === 'traces'} />
      <Evidence matter={matter} window={window} />
    </section>
  )
}

/** Why nobody is told. The title says until when. */
const Planned = ({ window: w }: { window: NonNullable<Rule['window']> }) => <>The silence was planned: <span className="text-foreground">{w.reason}</span></>

/** Every series that is past the line. */
function Breaches({ r, print }: { r: Rule; print: Print }) {
  const breaches = r.state!.breaches
  type Breach = AlertState['breaches'][number]
  const { fingerprint: _, ...named } = breaches[0]!.labels
  return (
    <Panel title={`Breaching now, ${breaches.length}`} bodyClassName="max-w-3xl">
      <DataTable
        rows={breaches}
        rowKey={(b) => JSON.stringify(b.labels)}
        columns={[
          {
            key: 'series',
            header: capital(Object.keys(named).join(', ')),
            cell: ({ labels: { fingerprint, ...rest } }) => {
              const name = Object.values(rest).join(', ')
              return fingerprint ? <Link to="/exceptions/$fingerprint" params={{ fingerprint }} className="font-semibold hover:underline">{name}</Link> : <span className="font-semibold">{name}</span>
            },
            sort: (b) => Object.values(b.labels).join(),
          },
          ...(r.condition.type === 'anomaly' ? [{ key: 'normal', header: 'Normally', align: 'right' as const, cell: (b: Breach) => print(b.expected) }] : []),
          { key: 'value', header: 'Now', align: 'right', cell: (b) => <span className="font-semibold text-error">{print(b.value)}</span>, sort: (b) => b.value },
          ...(breaches.some((b) => b.replay)
            ? [{ key: 'watch', header: '', align: 'right' as const, width: '7rem', cell: ({ replay }: Breach) => replay && <Button asChild variant="outline" size="xs"><Link to="/replays/$id" params={{ id: replay.session_id }} search={{ at: replay.at }}><Play /> Watch</Link></Button> }]
            : []),
        ]}
      />
    </Panel>
  )
}

/** The one exception that a rule on them is about: the one it watches, or the only one that broke it. */
const exceptionOf = ({ query: q, state }: Rule) => (q.source === 'exceptions' ? (q.fingerprint ?? (state?.breaches.length === 1 ? state.breaches[0]!.labels.fingerprint : undefined)) : undefined)

/**
 * The people whose requests failed while it fired, now or the last time, or who hit the exception. Only where that is
 * what the rule is about: the requests of a service, or exceptions. Under a full disk, or several new exceptions, it would
 * name everyone whose payment failed meanwhile, and rage clicks are no failed requests: their replays tell it.
 */
function Affected({ r }: { r: Rule }) {
  const q = r.query
  // To the minute, so that it is asked for once a minute, not with every look at the page.
  const now = Math.ceil(Date.now() / MINUTE) * MINUTE
  const last = r.events.findIndex((e) => e.state === 'firing')
  const services = servicesOf(r)
  const only = exceptionOf(r)
  const about = q.source === 'traces' || (q.source === 'exceptions' && !/new|regression/.test(r.condition.type)) || (q.source !== 'replays' && (only || services.length))
  if (!about || (!isFiring(r) && last < 0)) return null
  const [since, to] = isFiring(r) ? [r.state!.since, now] : [r.events[last]!.at, Date.parse(r.events[last - 1]?.at ?? iso(now))]
  // The server looks back 30 days at the most.
  const from = Math.max(Date.parse(since), to - 30 * DAY)
  const when = isFiring(r) ? `since ${moment(since)}` : `from ${between(since, to)}`
  return (
    <ImpactPanel
      from={iso(from)}
      to={iso(to)}
      services={services}
      fingerprint={only}
      title={isFiring(r) ? 'Who was affected' : 'Who was affected the last time'}
      note={only ? capital(when) : `${services.length ? `By failed requests to ${and(services)}` : 'By failed requests'} ${when}`}
    />
  )
}

/** The services a rule is about: those it watches, or else those that broke it. A metric may name its own. */
function servicesOf({ query: q, state }: Rule): string[] {
  const watched = 'service' in q ? [q.service ?? []].flat() : 'where' in q ? (q.where ?? []).filter((w) => w.startsWith('service.name:')).map((w) => w.slice(13)) : []
  return watched.length ? watched : [...new Set((state?.breaches ?? []).map((b) => b.labels.service ?? b.labels['service.name']).filter((s) => s !== undefined))]
}

/** Who hears of it: the rule's own channels, then what the routes under On-call add, each once. */
function Told({ r }: { r: Rule }) {
  const person = usePeople()
  const oncall = useApi<Oncall>('/v1/oncall')
  const services = aboutOf(r)
  const rows = new Map<string, ReactNode>()
  const add = (picture: ReactNode, name: string, what: string) => {
    if (!rows.has(name + what)) rows.set(name + what, <li key={name + what} className="flex min-h-7 items-center gap-3">{picture}<span className="min-w-0 text-pretty"><span className="font-semibold">{name}</span> <span className="text-muted-foreground">{what}</span></span></li>)
  }
  const face = (who: string, what: string) => add(<Avatar user={person(who)} className="self-start" />, person(who).first, what)
  const tell = (channels: AlertRule['channels'], only = '') => {
    for (const c of channels) {
      if (c.type === 'email') for (const to of c.to) face(to, `by email${only}`)
      else add(<span className="grid size-7 shrink-0 place-items-center self-start rounded-full bg-fill"><Send className="size-3.5" /></span>, addressOf(c).name, addressOf(c).to + only)
    }
  }
  tell(r.channels)
  for (const route of routesFor(oncall.data?.routes ?? [], r.severity ?? 'warning', services)) {
    const only = !services && route.services.length ? `, when it is about ${or(route.services)}` : ''
    const s = oncall.data!.schedules.find((x) => x.id === route.schedule_id)
    if (s) face(s.now.current, `on call for ${s.name}${only}`)
    if (s && route.escalate_after_minutes !== null && s.now.next !== s.now.current) face(s.now.next, `if nobody is on it after ${route.escalate_after_minutes} minutes${only}`)
    tell(route.channels, only)
  }
  // The alert's own channels are known already, whatever becomes of the routes.
  return (
    <div className="grid gap-2.5">
      {rows.size > 0 && <ul className="grid gap-2.5">{[...rows.values()]}</ul>}
      <Once of={[oncall]} rows={2}>
        {!rows.size && <Empty slim title="Nobody">Add a channel to the alert, or a route under <Link to="/oncall" className="font-medium text-primary">On-call</Link> that takes it.</Empty>}
      </Once>
    </div>
  )
}

/** What rules did, a line for each time, newest first. `named` begins each line with the name of its rule. */
export function Story({ events, rules, named = false }: { events: AlertEvent[]; rules: AlertRule[]; named?: boolean }) {
  const [all, setAll] = useState(false)
  const unit = useUnits()
  const ruleOf = (e: AlertEvent) => rules.find((r) => !e.rule_id || r.id === e.rule_id)
  const lines = storyOf(events, (e) => {
    const r = ruleOf(e)
    return r && { rule: r, print: printOf(r.query, unit(r.query)).value }
  })
  if (!lines.length) return <Empty slim title="Nothing yet">A line comes here when an alert begins to fire, when it is over, and when its data stops.</Empty>
  const first = 8
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
      <ol className="grid w-full grid-cols-[auto_9px_minmax(0,1fr)] gap-x-3.5 gap-y-2.5">
        {(all ? lines : lines.slice(0, first)).map(({ event: e, tone, words }) => (
          <li key={`${e.rule_id}${e.at}${e.state}`} className="col-span-3 grid grid-cols-subgrid items-baseline">
            <time dateTime={e.at} title={clock(e.at)} className="num text-sm text-muted-foreground">{moment(e.at)}</time>
            <Lamp tone={tone} />
            <span className="text-pretty [overflow-wrap:anywhere]">
              {named ? (ruleOf(e) ? <Link to="/alerts/$id" params={{ id: e.rule_id! }} className="font-semibold hover:underline">{ruleOf(e)!.name}</Link> : <span className="text-muted-foreground">An alert that is gone</span>) : null} {named ? words : capital(words.replace(/^is /, ''))}
            </span>
          </li>
        ))}
      </ol>
      {!all && lines.length > first && <Button variant="ghost" size="sm" className="-ml-3.5 text-muted-foreground" onClick={() => setAll(true)}>{lines.length - first} more</Button>}
    </div>
  )
}
