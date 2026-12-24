// Service level objectives: promises about a service or an uptime check, and how much room is left to keep them.
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { TimeSeries } from '@/components/chart'
import { confirmed } from '@/components/confirm'
import { Evidence } from '@/components/evidence'
import { BellRing, MoreHorizontal, Plus, Target, Trash2 } from '@/components/icons'
import { DataTable, Empty, ErrorBox, Field, Lamp, Loading, Meter, Once, Panel, Segmented, Stat, StatStrip, State } from '@/components/kit'
import { useDeployMarkers } from '@/components/metric-chart'
import { PageBar } from '@/components/shell'
import { Facts } from '@/components/side-sheet'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, useApi } from '@/lib/api'
import { type Deployment, mattersOf } from '@/lib/attention'
import { compact, duration, roughly } from '@/lib/format'
import { useCan } from '@/lib/session'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'
import { DAY, days, goneIn, headlineOf, needsSomeone, nines, paceOf, promiseOf, sentenceOf, type Slo, type SloSpec, spentOf, STAND, standingOf, subjectOf, times, within } from './slo-words'

type SloDetail = Slo & { budget: [at: number, left: number][]; interval_seconds: number }

/** Every promise with what is left of its budget, those in trouble first. */
export function SlosPage() {
  const list = useApi<{ slos: Slo[]; latency_thresholds_ms: number[] }>('/v1/slos', {}, { refetchInterval: 60_000 })
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)
  const canEdit = useCan('slos:write')
  const slos = list.data?.slos ?? []
  const stand = standingOf(slos)
  const add = canEdit && <Button size="sm" onClick={() => setAdding(true)}><Plus /> New SLO</Button>
  return (
    <>
      <PageBar title="SLOs" state={stand && <State tone={stand.tone}>{stand.words}</State>}>{!(list.data && !slos.length) && add}</PageBar>
      <div className="page @container">
        <Once of={[list]}>
          {/* On a phone the promise and what is left of it are enough. */}
          <div className="[&_th:first-child]:w-full @3xl:[&_th:first-child]:w-2/5 @max-3xl:[&_:is(td,th):is(:nth-child(2),:nth-child(3))]:hidden @max-xl:[&_:is(td,th):nth-child(4)]:hidden">
            <DataTable
              rows={[...slos].sort((a, b) => STAND[a.status].rank - STAND[b.status].rank)}
              rowKey={(s) => s.id}
              onRowClick={(s) => navigate({ to: '/slos/$id', params: { id: s.id } })}
              empty={
                <Empty icon={<Target />} title="No SLOs yet">
                  <p>Promise what people can count on, such as 99.9% of checkouts succeeding, and see how much room is left.</p>
                  {add && <div className="mt-4">{add}</div>}
                </Empty>
              }
              columns={[
                {
                  key: 'name',
                  header: 'Promise',
                  cell: (s) => (
                    <span className="flex gap-3 py-2 whitespace-normal">
                      <Lamp tone={STAND[s.status].tone} says={STAND[s.status].words} className="mt-[5.5px]" />
                      <span className="grid min-w-0">
                        <span className="font-semibold [overflow-wrap:anywhere]">{s.name}</span>
                        <span className="font-normal text-muted-foreground">{promiseOf(s)}</span>
                      </span>
                    </span>
                  ),
                  sort: (s) => s.name.toLowerCase(),
                },
                { key: 'of', header: 'Measured on', cell: (s) => <span className="block max-w-[28ch] truncate">{subjectOf(s)}</span>, sort: subjectOf },
                { key: 'sli', header: 'Kept', align: 'right', cell: (s) => <span className={broken(s) ? 'font-semibold text-error' : undefined}>{nines(s.sli)}</span>, sort: (s) => s.sli ?? -1 },
                { key: 'burn', header: 'Burning, last hour', align: 'right', cell: (s) => <span className={s.status === 'burning fast' ? 'font-semibold text-error' : undefined} title={`Over the last 6 hours: ${paceOf(s.burn_6h)}`}>{paceOf(s.burn_1h)}</span>, sort: (s) => s.burn_1h ?? -1 },
                { key: 'budget', header: 'Budget left', align: 'right', cell: (s) => <BudgetLeft of={s} />, sort: (s) => s.remaining ?? -99 },
              ]}
            />
          </div>
        </Once>
      </div>
      {adding && <AddSlo thresholds={list.data?.latency_thresholds_ms ?? []} onClose={() => setAdding(false)} />}
    </>
  )
}

/** Fewer were good than promised. */
const broken = (s: Slo) => s.sli !== null && s.sli < s.objective
const spent = (s: Slo) => s.remaining !== null && s.remaining <= 0
const meterTone = (s: Slo) => (needsSomeone(s) ? (STAND[s.status].tone as 'red' | 'amber') : undefined)

function BudgetLeft({ of: s }: { of: Slo }) {
  const left = s.remaining
  return (
    <span className="flex items-center justify-end gap-3" title={spent(s) && left ? `And ${Math.round(-left * 100)}% more than there was` : undefined}>
      {left !== null && <Meter value={left} tone={meterTone(s)} className="w-28 @max-xl:hidden" />}
      <span className={cn('min-w-12 font-semibold', spent(s) ? 'text-error' : left !== null && 'text-foreground')}>{left === null ? '–' : spent(s) ? 'spent' : left < 0.01 ? '<1%' : `${Math.floor(left * 100)}%`}</span>
    </span>
  )
}

export function SloPage() {
  const { id } = useParams({ from: '/slos/$id' })
  const found = useApi<SloDetail>(`/v1/slos/${id}`, {}, { refetchInterval: 60_000 })
  if (found.data && !found.isPlaceholderData) return <Promised key={id} slo={found.data} error={found.error} />
  return (
    <>
      <PageBar title="SLO" />
      <div className="page">{found.error ? <ErrorBox error={found.error} /> : <Loading rows={8} />}</div>
    </>
  )
}

/** One promise: what is left of its budget, how it went, what uses it up, and what it is measured on. */
function Promised({ slo: s, error }: { slo: SloDetail; error: unknown }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const canEdit = useCan('slos:write')
  const canAlert = useCan('alerts:write')
  // The deployments and the examples stay the same while somebody reads.
  const [now] = useState(() => Math.ceil(Date.now() / 60_000) * 60_000)
  const range = { from: now - s.window_days * DAY, to: now }
  const ofService = s.kind !== 'uptime'
  const markers = useDeployMarkers(range, [s.service], ofService)
  const deployments = useApi<{ deployments: Deployment[] }>(ofService && needsSomeone(s) ? '/v1/deployments' : null, { from: iso(range.from), to: iso(range.to) }, { staleTime: 60_000 })
  // Judged by what is promised: a deployment that only got slower does not explain requests that fail, nor the other way round.
  const [asked, other] = s.kind === 'latency' ? (['latency', 'errors'] as const) : (['errors', 'latency'] as const)
  const judged = (deployments.data?.deployments ?? []).map((d) => ({ ...d, verdict: d.verdict && { ...d.verdict, verdict: d.verdict[asked], [other]: 'same' } }))
  const matter = ofService && needsSomeone(s) ? mattersOf({ rules: [], checks: [], groups: [], slos: [s], deployments: judged }).find((m) => m.id === s.id) : undefined
  const about = subjectOf(s)
  const stand = STAND[s.status]
  const gone = goneIn(s)
  const used = spentOf(s)
  const counted = s.kind === 'uptime' ? 'checks' : 'requests'
  const remove = async () => {
    if (!(await confirmed({ title: `Delete “${s.name}”?`, body: `It goes for everyone in this project. The ${counted} it was measured on stay.`, action: 'Delete' }))) return
    try {
      await api(`/v1/slos/${s.id}`, {}, { method: 'DELETE' })
      queryClient.invalidateQueries({ queryKey: ['/v1/slos'] })
      navigate({ to: '/slos' })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const alertOnBurn = () =>
    api<{ id: string }>('/v1/alerts', {}, { method: 'POST', body: burnAlert(s) }).then(
      ({ id }) => navigate({ to: '/alerts/$id', params: { id }, search: {} }),
      (e: Error) => toast.error(e.message),
    )
  const burn = (label: string, rate: number | null, fast: number) => (
    <Stat label={label} value={rate === null ? '–' : rate < 0.05 ? 'None' : `${times(rate)} times`} tone={(rate ?? 0) >= fast ? 'error' : undefined} hint={rate === null ? `no ${counted}` : rate < 0.05 ? 'nothing went wrong' : 'what the budget can bear'} />
  )
  return (
    <>
      <PageBar title={<span className="line-clamp-2 [overflow-wrap:anywhere] whitespace-normal">{s.name}</span>} state={<State tone={stand.tone}>{stand.words}</State>}>
        {ofService ? (
          <Button asChild variant="outline" size="sm"><Link to="/services/$service" params={{ service: s.service }} search={{ range: s.window_days <= 1 ? '24h' : '7d' }}>Open {s.service}</Link></Button>
        ) : (
          s.check && <Button asChild variant="outline" size="sm"><Link to="/uptime/$id" params={{ id: s.check.id }}>Open the check</Link></Button>
        )}
        {canAlert && s.kind === 'availability' && <Button variant="outline" size="sm" title="Adds an alert that fires when the last hour burns the budget 14.4 times too fast" onClick={alertOnBurn}><BellRing /> Alert on fast burn</Button>}
        {canEdit && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" size="icon-sm" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end"><DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Delete</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
        )}
      </PageBar>
      <div className="page @container">
        {!!error && <ErrorBox error={error} />}
        <section aria-label="Budget" className="grid grid-cols-[minmax(0,1fr)] gap-6">
          <header className="grid gap-1.5">
            <h2 className="max-w-[44ch] text-2xl font-semibold tracking-[-0.025em] text-balance">{headlineOf(s)}</h2>
            <p className="text-pretty text-muted-foreground">The promise is that {sentenceOf(s, about)}.{gone && ` At the pace of the last hour the budget is gone in ${gone}.`}</p>
          </header>
          {s.budget.length < 2 ? (
            <Empty slim title={s.total ? 'Not enough data yet' : `No ${counted} in ${days(s.window_days)}`}>{!s.total ? 'The budget is drawn here once there are some.' : ofService ? 'The service had too few requests in this time to draw a line.' : 'The check has not run often enough in this time to draw a line.'}</Empty>
          ) : (
            <TimeSeries
              label={`Budget left, over ${days(s.window_days)}`}
              quiet
              // A line that says all is well needs less room.
              height={needsSomeone(s) ? 240 : 160}
              times={s.budget.map(([at]) => at / 1000)}
              series={[{ label: 'budget left', color: 'var(--s1)', values: s.budget.map(([, left]) => left) }]}
              format={(v) => `${Math.round(v * 100)}%`}
              limit={s.budget.some(([, left]) => left < 0) ? { value: 0, label: 'spent', below: true } : undefined}
              markers={markers.filter((m) => m.bad)}
            />
          )}
        </section>
        {s.total > 0 && (
          <StatStrip>
            <Stat label="Kept" value={nines(s.sli)} tone={broken(s) ? 'error' : undefined} hint={`${nines(s.objective)} promised`} />
            <Stat label={used.label} value={used.bad} tone={spent(s) ? 'error' : undefined} hint={`${used.allowed} allowed so far`} />
            {burn('Burn, last hour', s.burn_1h, 14.4)}
            {burn('Burn, last 6 hours', s.burn_6h, 6)}
            <Stat label={ofService ? 'Requests' : 'Checks'} value={compact(s.total)} hint={`in ${days(s.window_days)}`} />
          </StatStrip>
        )}
        {matter && (
          // Its budget is what this page is about, so that tile is left out; without any other the part is not there.
          <Panel title="What uses it up" className="hidden has-[.placeholder]:block has-[a:not([href*='/slos/'])]:block [&_a[href*='/slos/']]:hidden">
            <Evidence matter={matter} window={{ from: Math.max(range.from, now - 7 * DAY), to: now }} />
          </Panel>
        )}
        <Panel title="What it is measured on">
          <Facts
            className="max-w-[46rem]"
            rows={[
              s.description && ['About it', s.description],
              ['Counted', ofService ? `every request to ${about}` : `every check of ${about}, outside planned maintenance`],
              ['Good', s.kind === 'latency' ? `finished within ${within(s.threshold_ms)}` : ofService ? 'did not fail' : 'passed. A check run from several places counts as failed when it is down'],
              ['Promised', `${nines(s.objective)} of them, over the last ${days(s.window_days)}`],
              ['Its budget', `the other ${nines(1 - s.objective)}. Once it is spent, the promise is not kept`],
              ['Burning fast', `14.4 times too fast in the last hour, and 6 times in the last six. At that pace the budget is gone in ${roughly((s.window_days * DAY) / 14.4)}`],
            ]}
          />
        </Panel>
      </div>
    </>
  )
}

/**
 * Burning the budget 14.4 times too fast over an hour is the same as an error rate above 14.4 times the
 * share allowed to fail, so an ordinary alert rule on the service's error rate watches it.
 */
const burnAlert = (s: SloSpec) => ({
  name: `${s.name}: burning fast`,
  description: `Over the last hour ${s.service} failed fast enough to spend its ${s.window_days}-day error budget (objective ${nines(s.objective)}) in about ${Math.round((s.window_days * 24) / 14.4)} hours.`,
  query: { source: 'traces', measure: 'error_rate', service: [s.service] },
  condition: { type: 'threshold', reduce: 'avg', window_minutes: 60, op: 'above', threshold: Math.min(1, 14.4 * (1 - s.objective)) },
  channels: [],
})

const OBJECTIVES = [0.9, 0.95, 0.99, 0.995, 0.999, 0.9995, 0.9999]
const WINDOWS = [1, 7, 14, 28, 30]

/** A new promise: the fields stand in the order of the sentence they make. */
function AddSlo({ thresholds, onClose }: { thresholds: number[]; onClose: () => void }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [day] = useState(() => ({ from: iso(Date.now() - DAY), to: iso(Date.now()) }))
  const services = useApi<{ services: { service: string }[] }>('/v1/services', day)
  const checks = useApi<{ checks: { id: string; name: string }[] }>('/v1/uptime')
  const [spec, setSpec] = useState<SloSpec>({ name: '', description: '', service: '', kind: 'availability', objective: 0.999, window_days: 30 })
  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<SloSpec>) => setSpec((s) => ({ ...s, ...patch }))
  const uptime = spec.kind === 'uptime'
  const about = uptime ? checks.data?.checks.find((c) => c.id === spec.check_id)?.name : spec.service
  // What it is called unless somebody thinks of something better.
  const called = !about ? '' : uptime ? `${about} is up` : `Requests to ${about} ${spec.kind === 'latency' ? `finish within ${within(spec.threshold_ms)}` : 'succeed'}`
  const save = async () => {
    const named = { ...spec, name: spec.name.trim() || called.slice(0, 200) }
    const body = uptime ? { ...named, service: '', threshold_ms: undefined } : { ...named, check_id: undefined, threshold_ms: spec.kind === 'latency' ? spec.threshold_ms : undefined }
    setSaving(true)
    try {
      const { id } = await api<{ id: string }>('/v1/slos', {}, { method: 'POST', body })
      queryClient.invalidateQueries({ queryKey: ['/v1/slos'] })
      navigate({ to: '/slos/$id', params: { id } })
    } catch (e) {
      toast.error((e as Error).message)
      setSaving(false)
    }
  }
  const pick = (label: string, value: string, onChange: (v: string) => void, options: [value: string, label: string][], className = 'w-full', placeholder?: string) => (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className={cn('num', className)}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>{options.map(([v, name]) => <SelectItem key={v} value={v} className="num">{name}</SelectItem>)}</SelectContent>
    </Select>
  )
  const over = <Field label="Over the last">{pick('Window', String(spec.window_days), (v) => set({ window_days: Number(v) }), WINDOWS.map((d) => [String(d), days(d)]))}</Field>
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add an SLO</DialogTitle>
          <DialogDescription>Promise what people can count on. What may go wrong all the same is its budget.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault()
            if (about && !saving) save()
          }}
        >
          <Field label="Measured on" className="justify-items-start">
            <Segmented label="Measured on" value={uptime ? 'uptime' : 'service'} onChange={(on) => set(on === 'uptime' ? { kind: 'uptime', threshold_ms: undefined } : { kind: 'availability' })} options={[{ value: 'service', label: 'A service' }, { value: 'uptime', label: 'An uptime check' }]} />
          </Field>
          <div className="grid gap-x-4 gap-y-5 sm:grid-cols-[8rem_minmax(0,1fr)]">
            <Field label="Objective">{pick('Objective', String(spec.objective), (v) => set({ objective: Number(v) }), OBJECTIVES.map((o) => [String(o), nines(o)]))}</Field>
            {uptime ? (
              <Field label="Of checks of" error={checks.error?.message} hint={checks.data && !checks.data.checks.length && 'There are no uptime checks yet.'}>
                {pick('Uptime check', spec.check_id ?? '', (check_id) => set({ check_id }), (checks.data?.checks ?? []).map((c) => [c.id, c.name]), 'w-full', checks.isLoading ? 'Loading…' : 'Choose a check')}
              </Field>
            ) : (
              <Field label="Of requests to" error={services.error?.message} hint={services.data && !services.data.services.length && 'No service had requests in the last day.'}>
                {pick('Service', spec.service, (service) => set({ service }), (services.data?.services ?? []).map((s) => [s.service, s.service]), 'w-full', services.isLoading ? 'Loading…' : 'Choose a service')}
              </Field>
            )}
            {uptime && over}
          </div>
          {!uptime && (
            <div className="grid gap-x-4 gap-y-5 sm:grid-cols-[minmax(0,1fr)_8rem]">
              <Field label="Must">
                <div className="flex flex-wrap items-center gap-2">
                  <Segmented label="Kind" value={spec.kind} onChange={(kind) => set({ kind, threshold_ms: kind === 'latency' ? (spec.threshold_ms ?? 250) : undefined })} options={[{ value: 'availability', label: 'succeed' }, { value: 'latency', label: 'finish within' }]} />
                  {spec.kind === 'latency' && pick('Latency threshold', String(spec.threshold_ms ?? ''), (v) => set({ threshold_ms: Number(v) }), thresholds.map((t) => [String(t), within(t)]), 'w-24')}
                </div>
              </Field>
              {over}
            </div>
          )}
          <div className="grid gap-1 rounded-xl bg-foreground/5 p-4" aria-live="polite">
            <p className="font-semibold text-pretty">{about ? sentenceOf(spec, about) : promiseOf(spec)}</p>
            <p className="text-sm text-pretty text-muted-foreground">Its budget is {nines(1 - spec.objective)} of {uptime ? 'checks' : 'requests'}, or {duration((1 - spec.objective) * spec.window_days * DAY)} of being down.</p>
          </div>
          <Field label="Name"><Input value={spec.name} onChange={(e) => set({ name: e.target.value })} placeholder={called || 'Checkout succeeds'} aria-label="Name" maxLength={200} /></Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!about || saving}>{saving ? 'Adding…' : 'Add SLO'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
