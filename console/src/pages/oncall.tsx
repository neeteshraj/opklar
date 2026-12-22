import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { ArrowDown, ArrowUp, Clock, Pencil, Plus, Trash2, UserRound, Users } from '@/components/icons'
import { CopyButton, Empty, ErrorBox, Loading, Panel, Segmented } from '@/components/kit'
import { Field } from '@/components/query-fields'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { type AlertChannel, api, type Severity, useApi } from '@/lib/api'
import { clock } from '@/lib/format'
import { useAccount, useCan } from '@/lib/session'
import { cn } from '@/lib/utils'
import { ChannelRow, channelLabel, SeverityTag } from './alerts'

/** Someone else on call for a while: a swap, or cover for a day off. */
type Override = { who: string; from: string; to: string; reason: string }
type ScheduleSpec = { name: string; members: string[]; rotation: 'daily' | 'weekly'; handoff_hour: number; start: string; overrides?: Override[] }
type Schedule = ScheduleSpec & { id: string; calendar: boolean; now: { current: string; next: string; until: string; override: { reason: string; standing_in_for: string } | null } }
/** The schedule as saved: its own settings, without what the server adds (its id, who is on now). */
const scheduleSpec = (s: Schedule): ScheduleSpec => ({ name: s.name, members: s.members, rotation: s.rotation, handoff_hour: s.handoff_hour, start: s.start, overrides: s.overrides ?? [] })
type RouteSpec = { name: string; position: number; severities: Severity[]; services: string[]; schedule_id: string | null; channels: AlertChannel[]; escalate_after_minutes: number | null; continue: boolean }
type Route = RouteSpec & { id: string }
type Overview = { schedules: Schedule[]; routes: Route[] }

const today = () => new Date().toISOString().slice(0, 10)
const BLANK_SCHEDULE: ScheduleSpec = { name: '', members: [], rotation: 'weekly', handoff_hour: 9, start: today() }
const BLANK_ROUTE: RouteSpec = { name: '', position: 0, severities: [], services: [], schedule_id: null, channels: [], escalate_after_minutes: null, continue: false }
const strip = <T extends { id: string }>({ id: _, ...rest }: T) => rest
/** Hours and minutes until a time, for "hands over in". */
function inWords(iso: string) {
  const m = Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60_000))
  if (m < 60) return `${m}m`
  if (m < 48 * 60) return `${Math.floor(m / 60)}h ${m % 60}m`
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
}

/** On-call: who answers alerts now, by rotation, and the routes that bring alerts to them. */
export function OncallPage() {
  const { data, error, isLoading } = useApi<Overview>('/v1/oncall')
  const alerts = useApi<{ email: boolean }>('/v1/alerts')
  const canEdit = useCan('alerts:write')
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['/v1/oncall'] })
  const [schedule, setSchedule] = useState<{ id?: string; spec: ScheduleSpec } | null>(null)
  const [overriding, setOverriding] = useState<Schedule | null>(null)
  const [feed, setFeed] = useState<Schedule | null>(null)
  const [route, setRoute] = useState<{ id?: string; spec: RouteSpec } | null>(null)
  const schedules = data?.schedules ?? []
  const routes = data?.routes ?? []
  const nameOf = new Map(schedules.map((s) => [s.id, s.name]))

  const remove = async (kind: 'schedules' | 'routes', id: string, name: string) => {
    if (!window.confirm(`Delete “${name}”?`)) return
    await api(`/v1/oncall/${kind}/${id}`, {}, { method: 'DELETE' }).then(refresh, (e: Error) => toast.error(e.message))
  }
  const move = async (i: number, by: -1 | 1) => {
    const next = [...routes]
    const [r] = next.splice(i, 1)
    next.splice(i + by, 0, r!)
    await Promise.all(next.map((x, position) => (x.position === position ? null : api(`/v1/oncall/routes/${x.id}`, {}, { method: 'PUT', body: { ...strip(x), position } }))))
    await refresh()
  }

  return (
    <>
      <PageBar title="On-call">
        {canEdit && (
          <>
            <Button variant="outline" size="sm" className="h-7 gap-1.5 text-[12px]" onClick={() => setSchedule({ spec: BLANK_SCHEDULE })}><Plus className="size-3.5" /> Schedule</Button>
            <Button size="sm" className="h-7 gap-1.5 text-[12px]" onClick={() => setRoute({ spec: BLANK_ROUTE })}><Plus className="size-3.5" /> Route</Button>
          </>
        )}
      </PageBar>
      <div className="grid gap-3 p-4">
        <p className="max-w-3xl text-[12.5px] text-muted-foreground">
          Schedules say who answers alerts, turn by turn. Routes send each alert to whoever is on call, and to any channels, by its severity and the services it is about; the first route that matches wins unless it says to continue. If nobody acknowledges a firing alert in time, the next person on the schedule is told too. Uptime checks take the same routes, by their severity, with their tags standing for services.
        </p>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading rows={5} />
        ) : (
          <>
            <Panel title="On call now" bodyClassName="p-3">
              {!schedules.length ? (
                <Empty icon={<Users className="size-5" />} title="No schedules yet">{canEdit ? 'Add a schedule: the people who answer alerts, and how often they hand over.' : 'Someone who can edit alerts adds schedules here.'}</Empty>
              ) : (
                <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
                  {schedules.map((s) => (
                    <div key={s.id} className="grid gap-3 rounded-md border bg-background p-3">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium">{s.name}</span>
                        <span className="text-[11px] text-faint">{s.rotation}, hand-over {String(s.handoff_hour).padStart(2, '0')}:00 UTC</span>
                        {canEdit && (
                          <span className="ml-auto flex">
                            <IconButton label="Cover a shift" onClick={() => setOverriding(s)}><UserRound className="size-3.5" /></IconButton>
                            <IconButton label="Calendar link" onClick={() => setFeed(s)}><Clock className="size-3.5" /></IconButton>
                            <IconButton label="Edit" onClick={() => setSchedule({ id: s.id, spec: scheduleSpec(s) })}><Pencil className="size-3.5" /></IconButton>
                            <IconButton label="Delete" onClick={() => remove('schedules', s.id, s.name)}><Trash2 className="size-3.5" /></IconButton>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-[13px] font-semibold text-primary-foreground uppercase">{s.now.current[0]}</span>
                        <div className="grid min-w-0">
                          <span className="truncate text-[13px] font-medium">{s.now.current}</span>
                          <span className="text-[11.5px] text-muted-foreground">until {clock(s.now.until)} · hands over in {inWords(s.now.until)} to {s.now.next}</span>
                          {s.now.override && <span className="text-[11.5px] text-warn">covering for {s.now.override.standing_in_for}{s.now.override.reason ? `: ${s.now.override.reason}` : ''}</span>}
                        </div>
                      </div>
                      {(s.overrides ?? []).filter((o) => Date.parse(o.to) > Date.now()).length > 0 && (
                        <ul className="grid gap-1 text-[11.5px]">
                          {(s.overrides ?? []).map((o, i) => ({ o, i })).filter(({ o }) => Date.parse(o.to) > Date.now()).map(({ o, i }) => (
                            <li key={i} className="flex items-center gap-2 text-muted-foreground">
                              <span className="truncate"><span className="text-foreground">{o.who}</span> {clock(o.from)} to {clock(o.to)}{o.reason ? ` · ${o.reason}` : ''}</span>
                              {canEdit && (
                                <button type="button" className="ml-auto text-faint hover:text-error" aria-label="Remove this override" onClick={async () => (await save('/v1/oncall/schedules', s.id, { ...scheduleSpec(s), overrides: (s.overrides ?? []).filter((_, j) => j !== i) })) && refresh()}>
                                  <Trash2 className="size-3" />
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                      <ol className="flex flex-wrap gap-1">
                        {s.members.map((m) => (
                          <li key={m} className={cn('rounded-[4px] border px-1.5 py-0.5 text-[11px]', m === s.now.current ? 'border-primary/50 bg-primary/10 text-primary' : 'text-muted-foreground')}>{m}</li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
            <Panel title="Routes" bodyClassName="p-1">
              {!routes.length ? (
                <Empty title="No routes yet">Without routes, each alert goes only to the channels on its own rule. Add a route to bring alerts to whoever is on call.</Empty>
              ) : (
                <ol className="grid">
                  {routes.map((r, i) => (
                    <li key={r.id} className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 border-b px-3 py-2.5 last:border-0">
                      <span className="num text-[12px] text-faint">{String(i + 1).padStart(2, '0')}</span>
                      <div className="grid min-w-0 gap-1">
                        <span className="text-[13px] font-medium">{r.name}{r.continue && <span className="ml-2 text-[11px] font-normal text-faint">then keeps checking</span>}</span>
                        <span className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
                          {r.severities.length ? r.severities.map((s) => <SeverityTag key={s} severity={s} />) : <span>every severity</span>}
                          <span>·</span>
                          <span>{r.services.length ? r.services.join(', ') : 'every service'}</span>
                          <span className="text-faint">→</span>
                          {r.schedule_id && <span className="rounded-[4px] border px-1.5">on call: {nameOf.get(r.schedule_id) ?? 'deleted schedule'}</span>}
                          {r.channels.map((c, k) => <span key={k} className="rounded-[4px] border px-1.5">{channelLabel(c)}</span>)}
                          {r.escalate_after_minutes !== null && <span className="text-warn">escalates after {r.escalate_after_minutes}m</span>}
                        </span>
                      </div>
                      {canEdit && (
                        <span className="flex">
                          <IconButton label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-3.5" /></IconButton>
                          <IconButton label="Move down" disabled={i === routes.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-3.5" /></IconButton>
                          <IconButton label="Edit" onClick={() => setRoute({ id: r.id, spec: strip(r) as RouteSpec })}><Pencil className="size-3.5" /></IconButton>
                          <IconButton label="Delete" onClick={() => remove('routes', r.id, r.name)}><Trash2 className="size-3.5" /></IconButton>
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
          </>
        )}
      </div>
      {overriding && <OverrideDialog schedule={overriding} onClose={() => setOverriding(null)} onSaved={() => { setOverriding(null); refresh() }} />}
      {feed && <CalendarDialog schedule={feed} onClose={() => setFeed(null)} onChanged={refresh} />}
      {schedule && <ScheduleDialog initial={schedule.spec} id={schedule.id} onClose={() => setSchedule(null)} onSaved={() => { setSchedule(null); refresh() }} />}
      {route && <RouteDialog initial={route.spec} id={route.id} schedules={schedules} email={!!alerts.data?.email} onClose={() => setRoute(null)} onSaved={() => { setRoute(null); refresh() }} />}
    </>
  )
}

function IconButton({ label, children, ...props }: { label: string; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} title={label} {...props} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-30">
      {children}
    </button>
  )
}

async function save(path: string, id: string | undefined, body: unknown) {
  try {
    await api(id ? `${path}/${id}` : path, {}, { method: id ? 'PUT' : 'POST', body })
    return true
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Could not save')
    return false
  }
}

function ScheduleDialog({ initial, id, onClose, onSaved }: { initial: ScheduleSpec; id?: string; onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState(initial)
  const [members, setMembers] = useState(initial.members.join('\n'))
  const list = members.split(/[\n,]/).map((m) => m.trim()).filter(Boolean)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{id ? 'Edit schedule' : 'New schedule'}</DialogTitle>
          <DialogDescription>The people who answer alerts, in the order they take turns.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="Name"><Input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} placeholder="Backend" className="h-8" /></Field>
          <Field label="People"><Textarea value={members} onChange={(e) => setMembers(e.target.value)} placeholder={'ann@example.com\nbo@example.com'} rows={4} className="num text-[12.5px]" /></Field>
          <Field label="Hands over">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <Segmented label="Rotation" value={s.rotation} onChange={(rotation) => setS({ ...s, rotation })} options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }]} />
              <span className="text-muted-foreground">at</span>
              <Input type="number" min={0} max={23} value={s.handoff_hour} onChange={(e) => setS({ ...s, handoff_hour: Math.max(0, Math.min(23, Number(e.target.value) || 0)) })} className="h-8 w-16" aria-label="Hand-over hour, UTC" />
              <span className="text-muted-foreground">:00 UTC, from</span>
              <Input type="date" value={s.start} onChange={(e) => setS({ ...s, start: e.target.value })} className="h-8 w-40" aria-label="First turn starts" />
            </div>
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={!s.name.trim() || !list.length || !s.start} onClick={async () => (await save('/v1/oncall/schedules', id, { ...s, members: list })) && onSaved()}>Save schedule</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RouteDialog({ initial, id, schedules, email, onClose, onSaved }: { initial: RouteSpec; id?: string; schedules: Schedule[]; email: boolean; onClose: () => void; onSaved: () => void }) {
  const [r, setR] = useState(initial)
  const [services, setServices] = useState(initial.services.join(', '))
  const toggle = (s: Severity) => setR({ ...r, severities: r.severities.includes(s) ? r.severities.filter((x) => x !== s) : [...r.severities, s] })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{id ? 'Edit route' : 'New route'}</DialogTitle>
          <DialogDescription>Which alerts this route takes, and who hears about them.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="Name"><Input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder="Payments, critical" className="h-8" /></Field>
          <Field label="Severity">
            <div className="flex gap-1">
              {(['critical', 'warning', 'info'] as const).map((s) => (
                <button key={s} type="button" aria-pressed={r.severities.includes(s)} onClick={() => toggle(s)} className={cn('rounded-md border px-2 py-0.5 text-[12px] capitalize', r.severities.includes(s) ? 'border-primary/50 bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-secondary')}>{s}</button>
              ))}
              <span className="ml-2 self-center text-[11.5px] text-faint">{r.severities.length ? '' : 'none picked: every severity'}</span>
            </div>
          </Field>
          <Field label="Services, or uptime check tags"><Input value={services} onChange={(e) => setServices(e.target.value)} placeholder="every service" className="h-8" /></Field>
          <Field label="On call">
            <select value={r.schedule_id ?? ''} onChange={(e) => setR({ ...r, schedule_id: e.target.value || null })} className="h-8 rounded-md border bg-background px-2 text-[12.5px]">
              <option value="">nobody: channels only</option>
              {schedules.map((s) => <option key={s.id} value={s.id}>{s.name} (now {s.now.current})</option>)}
            </select>
          </Field>
          <Field label="Escalate">
            <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
              <span>after</span>
              <Input type="number" min={1} max={1440} value={r.escalate_after_minutes ?? ''} placeholder="never" disabled={!r.schedule_id} onChange={(e) => setR({ ...r, escalate_after_minutes: e.target.value ? Math.max(1, Number(e.target.value)) : null })} className="h-8 w-24" aria-label="Escalate after minutes" />
              <span>minutes unacknowledged, to the next person on call</span>
            </div>
          </Field>
          <Field label="Also notify">
            <div className="grid gap-2">
              {r.channels.map((ch, i) => (
                <ChannelRow key={i} channel={ch} email={email} onChange={(c) => setR({ ...r, channels: r.channels.map((x, j) => (j === i ? c : x)) })} onRemove={() => setR({ ...r, channels: r.channels.filter((_, j) => j !== i) })} />
              ))}
              <div>
                <Button variant="outline" size="sm" className="h-7 gap-1.5 text-[12px]" onClick={() => setR({ ...r, channels: [...r.channels, email ? { type: 'email', to: [] } : { type: 'slack', url: '' }] })}><Plus className="size-3.5" /> Add channel</Button>
              </div>
            </div>
          </Field>
          <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
            <input type="checkbox" checked={r.continue} onChange={(e) => setR({ ...r, continue: e.target.checked })} className="accent-[var(--primary)]" />
            Keep checking later routes after this one matches
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button
            size="sm"
            disabled={!r.name.trim() || (!r.schedule_id && !r.channels.length)}
            onClick={async () => (await save('/v1/oncall/routes', id, { ...r, services: services.split(',').map((s) => s.trim()).filter(Boolean), escalate_after_minutes: r.schedule_id ? r.escalate_after_minutes : null })) && onSaved()}
          >
            Save route
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The schedule as a feed for any calendar. Its address holds the only secret, so it is shown once, when made. */
function CalendarDialog({ schedule, onClose, onChanged }: { schedule: Schedule; onClose: () => void; onChanged: () => void }) {
  const me = useAccount().data?.user.email
  const [on, setOn] = useState(schedule.calendar)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const change = async (method: 'POST' | 'DELETE') => {
    setBusy(true)
    try {
      const made = await api<{ path: string } | null>(`/v1/oncall/schedules/${schedule.id}/calendar`, {}, { method })
      setLink(made?.path ? `${location.origin}${made.path}` : '')
      setOn(method === 'POST')
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not change the link')
    }
    setBusy(false)
  }
  const links: [string, string][] = link ? [['Everyone\u2019s shifts', link], ...(me && schedule.members.some((m) => m.toLowerCase() === me.toLowerCase()) ? [['Only yours, covers included', `${link}?who=${encodeURIComponent(me)}`] as [string, string]] : [])] : []
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{schedule.name} in your calendar</DialogTitle>
          <DialogDescription>A link to subscribe to from Google Calendar, Outlook, Apple Calendar or any other. It shows the last two weeks and the next three months, covers included, and follows changes to the schedule.</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-3 text-[12.5px]">
          {links.map(([label, value]) => (
            <Field key={label} label={label}>
              <div className="flex min-w-0 items-center gap-1">
                <Input readOnly value={value} aria-label={label} onFocus={(e) => e.target.select()} className="num h-8 min-w-0 text-[12px]" />
                <CopyButton value={value} label={label} />
              </div>
            </Field>
          ))}
          <p className="text-muted-foreground">
            {link ? 'Copy it now: it is not shown again. ' : on ? 'This schedule has a link, shown only when it was made. A new one replaces it: calendars using the old one stop updating. ' : ''}
            Anyone with the link can see who is on call, with their email address.
          </p>
        </div>
        <DialogFooter>
          {on && <Button variant="outline" size="sm" disabled={busy} onClick={() => change('DELETE')}>Turn off</Button>}
          {link ? <Button size="sm" onClick={onClose}>Done</Button> : <Button size="sm" disabled={busy} onClick={() => change('POST')}>{on ? 'Make a new link' : 'Make a link'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A datetime-local value for a time, in the browser's zone. */
const localInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

/** Someone covers a shift: from and to in the browser's time; they are paged instead, and escalated to as the rotation would be. */
function OverrideDialog({ schedule, onClose, onSaved }: { schedule: Schedule; onClose: () => void; onSaved: () => void }) {
  const [o, setO] = useState({ who: '', from: localInput(Date.now()), to: localInput(Date.now() + 86_400_000), reason: '' })
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cover a shift on {schedule.name}</DialogTitle>
          <DialogDescription>Someone else is on call for a while: a swap, or cover for a day off. They are told instead of whoever the rotation puts on; the rotation carries on as before around it.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="Who covers">
            <Input value={o.who} list="oncall-members" autoFocus placeholder="bo@example.com" onChange={(e) => setO({ ...o, who: e.target.value.trim() })} className="h-8 text-[12.5px]" />
            <datalist id="oncall-members">{schedule.members.map((m) => <option key={m} value={m} />)}</datalist>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="From (your time)"><Input type="datetime-local" value={o.from} onChange={(e) => setO({ ...o, from: e.target.value })} className="h-8 text-[12.5px]" /></Field>
            <Field label="To (your time)"><Input type="datetime-local" value={o.to} onChange={(e) => setO({ ...o, to: e.target.value })} className="h-8 text-[12.5px]" /></Field>
          </div>
          <Field label="Why (optional)"><Input value={o.reason} maxLength={200} placeholder="Ann is off" onChange={(e) => setO({ ...o, reason: e.target.value })} className="h-8 text-[12.5px]" /></Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button
            size="sm"
            disabled={busy || !o.who.includes('@') || !o.from || !o.to}
            onClick={async () => {
              setBusy(true)
              const override = { who: o.who, from: new Date(o.from).toISOString(), to: new Date(o.to).toISOString(), reason: o.reason.trim() }
              const ok = await save('/v1/oncall/schedules', schedule.id, { ...scheduleSpec(schedule), overrides: [...(schedule.overrides ?? []), override] })
              setBusy(false)
              if (ok) onSaved()
            }}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
