// What one changes on the on-call page: a schedule, a cover for a shift, a route, and the link for a calendar.
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { channelLabel, Channels } from '@/components/alert-channels'
import { useMembers, usePeople } from '@/components/alert-lookups'
import { and } from '@/components/alert-words'
import { Avatar } from '@/components/avatar'
import { ArrowUp, X } from '@/components/icons'
import { CopyButton, Field, Segmented } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, type Severity } from '@/lib/api'
import { formatTime, fromField, toField } from '@/lib/display'
import { useAccount } from '@/lib/session'
import { iso } from '@/lib/time'
import { type RouteSpec, type Schedule, type ScheduleSpec, shiftsOf, specOf, takesOf } from './oncall-shifts'

export async function save(path: string, id: string | undefined, body: unknown) {
  try {
    await api(id ? `${path}/${id}` : path, {}, { method: id ? 'PUT' : 'POST', body })
    return true
  } catch (e) {
    toast.error((e as Error).message)
    return false
  }
}

const splitted = (text: string) => text.split(/[\s,;]+/).filter(Boolean)
const Suggestions = ({ id, besides = [] }: { id: string; besides?: string[] }) => {
  const members = useMembers()
  return <datalist id={id}>{members.filter((m) => !besides.includes(m.email)).map((m) => <option key={m.id} value={m.email}>{m.name}</option>)}</datalist>
}

function Frame({ title, note, action, disabled, onSave, onClose, says, wide = false, children }: { title: string; note?: string; action: string; disabled: boolean; onSave: () => Promise<unknown>; onClose: () => void; says?: ReactNode; wide?: boolean; children: ReactNode }) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={wide ? 'sm:max-w-xl' : 'sm:max-w-lg'} {...(!note && { 'aria-describedby': undefined })}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {note && <DialogDescription>{note}</DialogDescription>}
        </DialogHeader>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">{children}</div>
        {says && <p className="rounded-xl bg-panel px-4 py-3 text-pretty">{says}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || disabled} onClick={() => { setBusy(true); void onSave().finally(() => setBusy(false)) }}>{action}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** When the turns change, in the reader's own time: "every Monday at 09:00". */
function handover({ rotation, handoff_hour, start }: ScheduleSpec) {
  const at = Date.parse(`${start}T${String(handoff_hour).padStart(2, '0')}:00:00Z`)
  if (Number.isNaN(at)) return ''
  return `every ${rotation === 'daily' ? 'day' : formatTime(at, { weekday: 'long' })} at ${formatTime(at, { hour: '2-digit', minute: '2-digit' })}`
}

export function ScheduleDialog({ initial, id, onClose, onSaved }: { initial: ScheduleSpec; id?: string; onClose: () => void; onSaved: () => void }) {
  const person = usePeople()
  const known = useMembers().map((m) => m.email)
  const [s, setS] = useState(initial)
  const [draft, setDraft] = useState('')
  const add = (more: string[]) => {
    setS({ ...s, members: [...new Set([...s.members, ...more])] })
    setDraft('')
  }
  // Someone typed and not yet added counts too.
  const members = [...new Set([...s.members, ...splitted(draft)])]
  return (
    <Frame
      title={id ? 'Edit the schedule' : 'Add a schedule'}
      action={id ? 'Save schedule' : 'Add schedule'}
      disabled={!s.name.trim() || !members.length || !s.start}
      onClose={onClose}
      onSave={() => save('/v1/oncall/schedules', id, { ...s, members }).then((ok) => ok && onSaved())}
      says={members.length > 1 && handover(s) && <>{and(members.map((m) => person(m).first))} take turns. The next one takes over <span className="font-semibold">{handover(s)}</span>, your time.</>}
    >
      <Field label="Name"><Input value={s.name} autoFocus={!id} aria-label="Name" maxLength={120} placeholder="The shop, day and night" onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>
      <Field label="People, in the order of their turns" hint="Anyone with an email address, also from outside this project.">
        {s.members.length > 0 && (
          <ol className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
            {s.members.map((m, i) => {
              const who = person(m)
              return (
                <li key={m} className="flex min-h-9 items-center gap-3">
                  <Avatar user={who} />
                  <span className="flex min-w-0 flex-1 flex-wrap gap-x-1.5"><span className="truncate font-medium">{who.name}</span>{who.name !== m && <span className="truncate text-muted-foreground">{m}</span>}</span>
                  <span className="flex text-muted-foreground">
                    <Button variant="ghost" size="icon-xs" aria-label={`Move ${who.name} up`} disabled={!i} onClick={() => setS({ ...s, members: s.members.with(i, s.members[i - 1]!).with(i - 1, m) })}><ArrowUp /></Button>
                    <Button variant="ghost" size="icon-xs" aria-label={`Take ${who.name} off`} onClick={() => setS({ ...s, members: s.members.filter((x) => x !== m) })}><X /></Button>
                  </span>
                </li>
              )
            })}
          </ol>
        )}
        <span className="flex gap-2">
          <Input
            value={draft}
            list="oncall-people"
            aria-label="Add someone"
            placeholder="ann@example.com"
            onChange={(e) => (known.includes(e.target.value) ? add([e.target.value]) : setDraft(e.target.value))}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add(splitted(draft)))}
          />
          <Button variant="outline" disabled={!splitted(draft).length} onClick={() => add(splitted(draft))}>Add</Button>
        </span>
        <Suggestions id="oncall-people" besides={s.members} />
      </Field>
      <div className="flex flex-wrap gap-5">
        <Field label="A turn lasts"><span className="flex h-9 items-center"><Segmented label="Rotation" value={s.rotation} onChange={(rotation) => setS({ ...s, rotation })} options={[{ value: 'daily', label: 'A day' }, { value: 'weekly', label: 'A week' }]} /></span></Field>
        <Field label="Hands over at">
          <span className="num flex h-9 items-center gap-2 text-muted-foreground">
            <Input type="number" min={0} max={23} value={s.handoff_hour} onChange={(e) => setS({ ...s, handoff_hour: Math.max(0, Math.min(23, Number(e.target.value) || 0)) })} className="w-18 text-foreground" aria-label="Hand-over hour, UTC" />
            :00 UTC
          </span>
        </Field>
        <Field label="First turn starts"><Input type="date" value={s.start} onChange={(e) => setS({ ...s, start: e.target.value })} className="w-36" aria-label="First turn starts" /></Field>
      </div>
    </Frame>
  )
}

/** Someone covers a shift: they are told instead, and the rotation goes on around it. */
export function CoverDialog({ schedules, onClose, onSaved }: { schedules: Schedule[]; onClose: () => void; onSaved: () => void }) {
  const person = usePeople()
  const me = useAccount().data?.user.email
  const [id, setId] = useState((schedules.find((s) => me && s.members.includes(me)) ?? schedules[0]!).id)
  const [o, setO] = useState({ who: '', from: toField(Date.now()), to: toField(Date.now() + 86_400_000), reason: '' })
  const schedule = schedules.find((s) => s.id === id)!
  const [from, to] = [fromField(o.from), fromField(o.to)]
  const long = to - from > 31 * 86_400_000
  const turns = from < to && !long ? [...new Set(shiftsOf({ ...schedule, overrides: [] }, from, to).map((t) => person(t.who).first))] : []
  return (
    <Frame
      title="Cover a shift"
      note="Someone else is on call for a while: a swap, or a day off. The turns go on as before around it."
      action="Cover it"
      disabled={!o.who.includes('@') || !turns.length}
      onClose={onClose}
      onSave={() => save('/v1/oncall/schedules', id, { ...specOf(schedule), overrides: [...(schedule.overrides ?? []), { who: o.who, from: iso(from), to: iso(to), reason: o.reason.trim() }] }).then((ok) => ok && onSaved())}
    >
      {schedules.length > 1 && (
        <Field label="Schedule">
          <Select value={id} onValueChange={setId}>
            <SelectTrigger aria-label="Schedule" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{schedules.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
      )}
      <Field label="Who covers">
        <Input value={o.who} list="oncall-covers" autoFocus aria-label="Who covers" placeholder="ann@example.com" onChange={(e) => setO({ ...o, who: e.target.value.trim() })} />
        <Suggestions id="oncall-covers" />
      </Field>
      <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
        <Field label="From, your time" hint={turns.length > 0 && `Then ${and(turns)} would be on call.`}><Input type="datetime-local" aria-label="From" value={o.from} onChange={(e) => setO({ ...o, from: e.target.value })} /></Field>
        <Field label="To, your time" error={to <= from ? 'That is before it starts.' : long && 'A cover lasts 31 days at the most.'}><Input type="datetime-local" aria-label="To" value={o.to} onChange={(e) => setO({ ...o, to: e.target.value })} /></Field>
      </div>
      <Field label="Why" hint="Shown with the schedule, if you give a reason."><Input value={o.reason} aria-label="Why" maxLength={200} placeholder="Ann is off" onChange={(e) => setO({ ...o, reason: e.target.value })} /></Field>
    </Frame>
  )
}

const Name = ({ children }: { children: ReactNode }) => <span className="text-foreground">{children}</span>
/** A route as one says it: "Critical, from any service: call whoever is on call for The shop, then the next one after 15 minutes". */
export function RouteWords({ r, schedules }: { r: RouteSpec; schedules: Schedule[] }) {
  const schedule = schedules.find((s) => s.id === r.schedule_id)
  const wait = r.escalate_after_minutes
  return (
    <>
      <Name>{takesOf(r)}</Name>:{' '}
      {r.schedule_id && <>call whoever is on call for <Name>{schedule?.name ?? 'a schedule that is gone'}</Name>{wait !== null && `, then the next one after ${wait === 1 ? 'a minute' : `${wait} minutes`}`}</>}
      {r.channels.length > 0 && <>{r.schedule_id && ', and '}tell <Name>{and(r.channels.map(channelLabel))}</Name></>}
      {r.continue && ', and go on to the next route'}.
    </>
  )
}

const SEVERITIES: Severity[] = ['critical', 'warning', 'info']
export function RouteDialog({ initial, id, schedules, email, onClose, onSaved }: { initial: RouteSpec; id?: string; schedules: Schedule[]; email?: boolean; onClose: () => void; onSaved: () => void }) {
  const person = usePeople()
  const [r, setR] = useState(initial)
  const [services, setServices] = useState(initial.services.join(', '))
  // The schedule it had may be gone by now.
  const spec = { ...r, services: services.split(',').map((s) => s.trim()).filter(Boolean), escalate_after_minutes: r.schedule_id ? r.escalate_after_minutes : null }
  const name = r.name.trim() || takesOf(spec).slice(0, 120)
  const told = !!r.schedule_id || r.channels.length > 0
  return (
    <Frame
      wide
      title={id ? 'Edit the route' : 'Add a route'}
      action={id ? 'Save route' : 'Add route'}
      disabled={!told}
      onClose={onClose}
      onSave={() => save('/v1/oncall/routes', id, { ...spec, name }).then((ok) => ok && onSaved())}
      says={told ? <RouteWords r={spec} schedules={schedules} /> : <span className="text-muted-foreground">Choose who is told: someone on call, a channel, or both.</span>}
    >
      <Field label="Which alerts" hint={!r.severities.length && 'None ticked takes all three.'}>
        <div className="flex h-9 flex-wrap items-center gap-x-6">
          {SEVERITIES.map((v) => (
            <label key={v} className="flex cursor-pointer items-center gap-2 capitalize">
              <Checkbox checked={r.severities.includes(v)} onCheckedChange={(on) => setR({ ...r, severities: SEVERITIES.filter((x) => (x === v ? on : r.severities.includes(x))) })} />
              {v}
            </label>
          ))}
        </div>
      </Field>
      <Field label="From which services" hint="Names of services, or tags of uptime checks, with commas between them."><Input value={services} aria-label="From which services" onChange={(e) => setServices(e.target.value)} placeholder="Any service" /></Field>
      <div className="flex flex-wrap gap-x-4 gap-y-5">
        <Field label="Call" className="flex-1 basis-56">
          <Select value={r.schedule_id ?? 'nobody'} onValueChange={(v) => setR({ ...r, schedule_id: v === 'nobody' ? null : v })}>
            <SelectTrigger aria-label="Call" className="w-full"><SelectValue placeholder="A schedule that is gone" /></SelectTrigger>
            <SelectContent>
              {schedules.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}, now {person(s.now.current).first}</SelectItem>)}
              <SelectItem value="nobody">Nobody, only the channels</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label="Then the next one after" hint="If nobody is on it by then.">
          <span className="flex h-9 items-center gap-2 text-muted-foreground">
            <Input type="number" min={1} max={1440} value={r.escalate_after_minutes ?? ''} placeholder="never" disabled={!r.schedule_id} onChange={(e) => setR({ ...r, escalate_after_minutes: e.target.value ? Math.max(1, Number(e.target.value)) : null })} className="num w-22 text-foreground" aria-label="Escalate after minutes" />
            minutes
          </span>
        </Field>
      </div>
      <Field label="Tell"><Channels channels={r.channels} email={email} onChange={(channels) => setR({ ...r, channels })} /></Field>
      <label className="flex cursor-pointer items-center gap-2"><Checkbox checked={r.continue} onCheckedChange={(on) => setR({ ...r, continue: on === true })} /> Then go on to the routes after this one</label>
      <Field label="Name"><Input value={r.name} aria-label="Name" maxLength={120} placeholder={name} onChange={(e) => setR({ ...r, name: e.target.value })} /></Field>
    </Frame>
  )
}

/** The schedule as a feed for any calendar. Its address holds the only secret, so it is shown once, when made. */
export function CalendarDialog({ schedule, onClose, onChanged }: { schedule: Schedule; onClose: () => void; onChanged: () => void }) {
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
      toast.error((e as Error).message)
    }
    setBusy(false)
  }
  const mine = me && schedule.members.some((m) => m.toLowerCase() === me.toLowerCase())
  const links: [string, string][] = link ? [['Everyone’s shifts', link], ...(mine ? [['Only yours, covers included', `${link}?who=${encodeURIComponent(me)}`] as [string, string]] : [])] : []
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{schedule.name} in your calendar</DialogTitle>
          <DialogDescription>A link to subscribe to from Google Calendar, Outlook, Apple Calendar or any other. It shows the last two weeks and the next three months, and follows every change.</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-4">
          {links.map(([label, value]) => (
            <Field key={label} label={label}>
              <span className="flex min-w-0 items-center gap-1 rounded-lg bg-panel pr-1">
                <Input readOnly value={value} aria-label={label} onFocus={(e) => e.target.select()} className="border-0 bg-transparent font-mono text-xs" />
                <CopyButton value={value} label={label} />
              </span>
            </Field>
          ))}
          <p className="text-pretty text-muted-foreground">
            {link ? 'Copy it now: it is not shown again. ' : on ? 'There is a link already, shown only when it was made. A new one replaces it, and calendars with the old one stop updating. ' : ''}
            Anyone with the link can see who is on call, with their email address.
          </p>
        </div>
        <DialogFooter>
          {on && <Button variant="outline" disabled={busy} onClick={() => change('DELETE')}>Turn off</Button>}
          {link ? <Button onClick={onClose}>Done</Button> : <Button disabled={busy} onClick={() => change('POST')}>{on ? 'Make a new link' : 'Make a link'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
