// Service level objectives: promises about a service or an uptime check, and how much room is left to keep them.
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { ArrowLeft, BellRing, Globe, Plus, Target, Trash2 } from '@/components/icons'
import { useState } from 'react'
import { toast } from 'sonner'
import { TimeSeries } from '@/components/chart'
import { DataTable, Empty, ErrorBox, Loading, Panel, Segmented, ServiceName, Stat, StatStrip } from '@/components/kit'
import { Field } from '@/components/query-fields'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, useApi } from '@/lib/api'
import { useCan } from '@/lib/session'
import { compact, duration } from '@/lib/format'
import { iso } from '@/lib/time'
import { cn } from '@/lib/utils'

type SloSpec = { name: string; description: string; service: string; kind: 'availability' | 'latency' | 'uptime'; threshold_ms?: number; check_id?: string; objective: number; window_days: number }
/** An uptime SLO's check; null once it is deleted. */
type CheckRef = { id: string; name: string; url: string; interval_seconds: number } | null
type Status = 'healthy' | 'at risk' | 'burning fast' | 'breached' | 'no data'
type Slo = SloSpec & { id: string; check?: CheckRef; sli: number | null; total: number; bad: number; remaining: number | null; burn_1h: number | null; burn_6h: number | null; status: Status }
type SloDetail = Slo & { budget: [number, number][]; interval_seconds: number }

const TONE: Record<Status, string> = {
  healthy: 'text-ok',
  'at risk': 'text-warn',
  'burning fast': 'text-error',
  breached: 'text-error',
  'no data': 'text-faint',
}

/** 0.999 as "99.9%", keeping the nines that matter. */
const nines = (v: number | null) => (v === null ? '–' : `${Number((v * 100).toFixed(v >= 0.999 ? 3 : 2))}%`)
const what = (s: SloSpec) => (s.kind === 'uptime' ? 'checks pass' : s.kind === 'availability' ? 'requests succeed' : `requests finish within ${duration(s.threshold_ms!)}`)

/** What an SLO is about: its service, or its uptime check. */
function Subject({ s }: { s: Slo }) {
  if (s.kind !== 'uptime') return <ServiceName name={s.service} />
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Globe className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{s.check ? s.check.name : 'deleted check'}</span>
    </span>
  )
}
const burnText = (b: number | null) => (b === null ? '–' : `${b < 10 ? b.toFixed(1) : Math.round(b)}×`)

function StatusTag({ status }: { status: Status }) {
  return <span className={cn('text-[11.5px] font-medium', TONE[status])}>{status}</span>
}

/** Budget left as a bar: full is untouched, empty is spent; past empty, how far over it went. */
function BudgetBar({ remaining }: { remaining: number | null }) {
  const left = Math.max(0, Math.min(1, remaining ?? 0))
  const spent = remaining !== null && remaining <= 0
  const color = remaining === null ? 'var(--faint)' : spent ? 'var(--error)' : remaining < 0.25 ? 'var(--warn)' : 'var(--ok)'
  return (
    <span className="flex items-center gap-2" title={spent ? `The budget is gone and ${Math.round(-remaining * 100)}% more besides` : undefined}>
      <span className={cn('h-1.5 w-24 overflow-hidden rounded-full', spent ? 'bg-error/25' : 'bg-secondary')}>
        <span className="block h-full" style={{ width: `${left * 100}%`, background: color }} />
      </span>
      <span className={cn('num w-20 text-right', spent ? 'text-error' : 'text-muted-foreground')}>
        {remaining === null ? '–' : spent ? (remaining < 0 ? `over ${Math.round(-remaining * 100)}%` : 'spent') : `${Math.round(remaining * 100)}%`}
      </span>
    </span>
  )
}

export function SlosPage() {
  const list = useApi<{ slos: Slo[]; latency_thresholds_ms: number[] }>('/v1/slos', {}, { refetchInterval: 60_000 })
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const canEdit = useCan('slos:write')
  return (
    <>
      <PageBar title="SLOs">
        {canEdit && (
          <Button size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setCreating(true)}>
            <Plus className="size-3.5" /> New SLO
          </Button>
        )}
      </PageBar>
      <div className="grid gap-3 p-4">
        <ErrorBox error={list.error} />
        <Panel bodyClassName="p-1">
          {list.isLoading ? (
            <Loading />
          ) : (
            <DataTable
              rows={list.data?.slos ?? []}
              rowKey={(s) => s.id}
              onRowClick={(s) => navigate({ to: '/slos/$id', params: { id: s.id } })}
              empty={
                <Empty icon={<Target className="size-5" />} title="No SLOs yet">
                  <span className="flex flex-col items-center gap-3">
                    Promise what users can count on, such as 99.9% of checkouts succeeding, and see how much room is left.
                    {canEdit && (
                      <Button size="sm" className="h-7 gap-1.5 rounded-md text-[12px]" onClick={() => setCreating(true)}>
                        <Plus className="size-3.5" /> New SLO
                      </Button>
                    )}
                  </span>
                </Empty>
              }
              columns={[
                {
                  key: 'name',
                  header: 'SLO',
                  cell: (s) => (
                    <span className="grid">
                      <span className="font-medium">{s.name}</span>
                      <span className="text-[11.5px] text-muted-foreground">
                        {nines(s.objective)} of {what(s)} over {s.window_days}d
                      </span>
                    </span>
                  ),
                  sort: (s) => s.name.toLowerCase(),
                },
                { key: 'service', header: 'Of', cell: (s) => <Subject s={s} />, sort: (s) => (s.kind === 'uptime' ? (s.check?.name ?? '') : s.service) },
                { key: 'sli', header: 'Now', align: 'right', cell: (s) => <span className={cn('num', s.sli !== null && s.sli < s.objective && 'text-error')}>{nines(s.sli)}</span>, sort: (s) => s.sli ?? -1 },
                { key: 'budget', header: 'Error budget left', cell: (s) => <BudgetBar remaining={s.remaining} />, sort: (s) => s.remaining ?? -99 },
                { key: 'burn', header: 'Burn 1h / 6h', align: 'right', cell: (s) => <span className="num text-muted-foreground">{burnText(s.burn_1h)} / {burnText(s.burn_6h)}</span>, sort: (s) => s.burn_1h ?? 0 },
                { key: 'status', header: 'Status', cell: (s) => <StatusTag status={s.status} />, sort: (s) => s.status },
              ]}
            />
          )}
        </Panel>
        <p className="text-[11.5px] text-faint">
          Burn rate is how fast the budget is being spent: 1× spends it exactly over the window. Burning fast means 14.4× over the last hour and 6× over six, the point at which
          a 30-day budget is gone in two days.
        </p>
      </div>
      {creating && <SloEditor thresholds={list.data?.latency_thresholds_ms ?? []} onClose={() => setCreating(false)} />}
    </>
  )
}

export function SloPage() {
  const { id } = useParams({ from: '/slos/$id' })
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const canEdit = useCan('slos:write')
  const canAlert = useCan('alerts:write')
  const slo = useApi<SloDetail>(`/v1/slos/${id}`, {}, { refetchInterval: 60_000 })
  const [deleting, setDeleting] = useState(false)
  const s = slo.data
  if (!s) return slo.error ? <div className="p-4"><ErrorBox error={slo.error} /></div> : <Loading />
  const remove = async () => {
    await api(`/v1/slos/${id}`, {}, { method: 'DELETE' }).catch((e: Error) => toast.error(e.message))
    queryClient.invalidateQueries({ queryKey: ['/v1/slos'] })
    navigate({ to: '/slos' })
  }
  const allowed = Math.round(s.total * (1 - s.objective))
  return (
    <>
      <PageBar
        back={
          <Link to="/slos" aria-label="All SLOs" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
        }
        title={
          <span className="flex items-center gap-2">
            {s.name} <StatusTag status={s.status} />
          </span>
        }
      >
        {s.kind === 'uptime' ? (
          s.check && (
            <Link to="/uptime/$id" params={{ id: s.check.id }} className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] hover:bg-secondary">
              <Subject s={s} />
            </Link>
          )
        ) : (
          <Link
            to="/services/$service"
            params={{ service: s.service }}
            search={{ range: s.window_days <= 1 ? '24h' : '7d' }}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] hover:bg-secondary"
          >
            <ServiceName name={s.service} />
          </Link>
        )}
        {canAlert && s.kind === 'availability' && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 rounded-md text-[12px]"
            title="An alert rule that fires when the last hour burns the budget 14.4 times too fast"
            onClick={() =>
              api<{ id: string }>('/v1/alerts', {}, { method: 'POST', body: burnAlert(s) }).then(
                ({ id: rule }) => navigate({ to: '/alerts/$id', params: { id: rule } }),
                (e: Error) => toast.error(e.message),
              )
            }
          >
            <BellRing className="size-3.5" /> Alert on fast burn
          </Button>
        )}
        {canEdit && (
          <Button variant="outline" size="icon" className="size-7 rounded-md" aria-label="Delete SLO" onClick={() => setDeleting(true)}>
            <Trash2 className="size-3.5" />
          </Button>
        )}
      </PageBar>
      <div className="grid gap-3 p-4">
        <p className="text-[12.5px] text-muted-foreground">
          {nines(s.objective)} of {s.kind === 'uptime' ? (s.check ? `${s.check.name}'s` : 'a deleted check’s') : `${s.service}'s`} {what(s)}, measured over a rolling {s.window_days} days
          {s.kind === 'uptime' && ', outside planned maintenance; a check run from several places counts as failing when it is down'}.
          {s.description && <span className="block text-faint">{s.description}</span>}
        </p>
        <StatStrip>
          <Stat label="Now" value={nines(s.sli)} tone={s.sli !== null && s.sli < s.objective ? 'error' : undefined} hint={`objective ${nines(s.objective)}`} />
          <Stat label="Error budget left" value={s.remaining === null ? '–' : s.remaining <= 0 ? 'spent' : `${Math.round(s.remaining * 100)}%`} tone={s.remaining !== null && s.remaining <= 0 ? 'error' : undefined} hint={s.check ? `${duration(s.bad * s.check.interval_seconds * 1000)} down of ${duration(s.total * (1 - s.objective) * s.check.interval_seconds * 1000)} allowed so far` : `${compact(s.bad)} of ${compact(allowed)} allowed bad ${s.kind === 'uptime' ? 'checks' : 'requests'}`} />
          <Stat label="Burn, last hour" value={burnText(s.burn_1h)} tone={(s.burn_1h ?? 0) >= 14.4 ? 'error' : undefined} hint="1× spends it over the window" />
          <Stat label="Burn, last 6 hours" value={burnText(s.burn_6h)} tone={(s.burn_6h ?? 0) >= 6 ? 'error' : undefined} />
          <Stat label={s.kind === 'uptime' ? 'Checks' : 'Requests'} value={compact(s.total)} hint={`in the last ${s.window_days}d`} />
        </StatStrip>
        <Panel title="Error budget left over the window" bodyClassName="p-3">
          {s.budget.length < 2 ? (
            <Empty title="Not enough data yet">{s.kind === 'uptime' ? 'The check has not run enough in this window to draw.' : 'The service has had too few requests in this window to draw.'}</Empty>
          ) : (
            <TimeSeries
              times={s.budget.map(([t]) => t / 1000)}
              series={[
                { label: 'budget left', color: 'var(--s1)', values: s.budget.map(([, v]) => v) },
                { label: 'spent', color: 'var(--error)', dashed: true, values: s.budget.map(() => 0) },
              ]}
              height={240}
              area
              format={(v) => `${Math.round(v * 100)}%`}
            />
          )}
        </Panel>
      </div>
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {s.name}?</DialogTitle>
            <DialogDescription>The objective is removed for everyone in this project. The requests it was measured on are kept.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeleting(false)}>Cancel</Button>
            <Button variant="destructive" size="sm" onClick={remove}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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

function SloEditor({ thresholds, onClose }: { thresholds: number[]; onClose: () => void }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [day] = useState(() => ({ from: iso(Date.now() - 86_400_000), to: iso(Date.now()) }))
  const services = useApi<{ services: { service: string }[] }>('/v1/services', day)
  const checks = useApi<{ checks: { id: string; name: string }[] }>('/v1/uptime')
  const [spec, setSpec] = useState<SloSpec>({ name: '', description: '', service: '', kind: 'availability', objective: 0.999, window_days: 30 })
  const set = (patch: Partial<SloSpec>) => setSpec((s) => ({ ...s, ...patch }))
  const uptime = spec.kind === 'uptime'
  const ready = spec.name.trim() && (uptime ? spec.check_id : spec.service && (spec.kind === 'availability' || spec.threshold_ms))
  const save = async () => {
    const body = uptime ? { ...spec, service: '', threshold_ms: undefined } : { ...spec, check_id: undefined, threshold_ms: spec.kind === 'latency' ? spec.threshold_ms : undefined }
    const created = await api<{ id: string }>('/v1/slos', {}, { method: 'POST', body })
    queryClient.invalidateQueries({ queryKey: ['/v1/slos'] })
    navigate({ to: '/slos/$id', params: { id: created.id } })
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New SLO</DialogTitle>
          <DialogDescription>A promise about one service, measured on its requests, or about one uptime check, measured on its checks.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) save().catch((err: Error) => toast.error(err.message))
          }}
        >
          <Field label="Name">
            <Input value={spec.name} onChange={(e) => set({ name: e.target.value })} placeholder="Checkout succeeds" maxLength={200} className="h-8 text-[13px]" />
          </Field>
          <Field label="Measured on">
            <div className="justify-self-start">
              <Segmented
                label="Measured on"
                value={uptime ? 'uptime' : 'service'}
                onChange={(on) => set(on === 'uptime' ? { kind: 'uptime', threshold_ms: undefined } : { kind: 'availability' })}
                options={[
                  { value: 'service', label: 'A service' },
                  { value: 'uptime', label: 'An uptime check' },
                ]}
              />
            </div>
          </Field>
          {uptime ? (
            <Field label="Uptime check">
              <Select value={spec.check_id ?? ''} onValueChange={(check_id) => set({ check_id })}>
                <SelectTrigger size="sm" className="h-8 text-[13px]" aria-label="Uptime check">
                  <SelectValue placeholder="Choose a check" />
                </SelectTrigger>
                <SelectContent>
                  {(checks.data?.checks ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id} className="text-[12.5px]">
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : (
          <>
          <Field label="Service">
            <Select value={spec.service} onValueChange={(service) => set({ service })}>
              <SelectTrigger size="sm" className="h-8 text-[13px]" aria-label="Service">
                <SelectValue placeholder="Choose a service" />
              </SelectTrigger>
              <SelectContent>
                {(services.data?.services ?? []).map((s) => (
                  <SelectItem key={s.service} value={s.service} className="text-[12.5px]">
                    <ServiceName name={s.service} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Good requests are those that">
            <div className="flex flex-wrap items-center gap-2">
              <Segmented
                label="Kind"
                value={spec.kind}
                onChange={(kind) => set({ kind, threshold_ms: kind === 'latency' ? (spec.threshold_ms ?? 250) : undefined })}
                options={[
                  { value: 'availability', label: 'succeed' },
                  { value: 'latency', label: 'finish within' },
                ]}
              />
              {spec.kind === 'latency' && (
                <Select value={String(spec.threshold_ms ?? '')} onValueChange={(v) => set({ threshold_ms: Number(v) })}>
                  <SelectTrigger size="sm" className="h-7 w-28 text-[12.5px]" aria-label="Latency threshold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {thresholds.map((t) => (
                      <SelectItem key={t} value={String(t)} className="text-[12.5px]">
                        {duration(t)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </Field>
          </>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Objective">
              <Select value={String(spec.objective)} onValueChange={(v) => set({ objective: Number(v) })}>
                <SelectTrigger size="sm" className="h-8 text-[13px]" aria-label="Objective">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {OBJECTIVES.map((o) => (
                    <SelectItem key={o} value={String(o)} className="num text-[12.5px]">
                      {nines(o)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Over the last">
              <Select value={String(spec.window_days)} onValueChange={(v) => set({ window_days: Number(v) })}>
                <SelectTrigger size="sm" className="h-8 text-[13px]" aria-label="Window">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[1, 7, 14, 28, 30].map((d) => (
                    <SelectItem key={d} value={String(d)} className="text-[12.5px]">
                      {d === 1 ? '1 day' : `${d} days`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <p className="text-[11.5px] text-faint">
            {nines(spec.objective)} over {spec.window_days} days leaves {duration((1 - spec.objective) * spec.window_days * 86_400_000)} of full outage, or{' '}
            {nines(1 - spec.objective)} of {uptime ? 'checks' : 'requests'}, as the error budget.
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!ready}>
              Create SLO
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
