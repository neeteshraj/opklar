// The public status pages: which checks they show, and what they tell visitors beyond those.
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { confirmed } from '@/components/confirm'
import { MoreHorizontal, Pencil, Plus, Trash2 } from '@/components/icons'
import { Empty, Field, Lamp, Once, Panel, Segmented, State, Switch, type Tone } from '@/components/kit'
import { everyText, RepeatFields, repeatBody, type RepeatValue } from '@/components/repeat-fields'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { api, useApi } from '@/lib/api'
import { fromField, toField } from '@/lib/display'
import { ago, between } from '@/lib/format'
import { iso } from '@/lib/time'
import { Address, Folded, Frame, Pills } from './uptime-parts'
import { type Check, slugOf } from './uptime-words'

/** domain: a host name of one's own that serves the page at its root; empty for none. */
type PageSpec = { title: string; slug: string; description: string; components: { check_id: string; name: string }[]; subscriptions: boolean; domain?: string }
type StatusPage = PageSpec & { id: string; subscribers: number }
const BLANK: PageSpec = { title: '', slug: '', description: '', components: [], subscriptions: false }
/** What visitors see of a check: of a paused one, that nothing is known. */
const lightOf = (c?: Check): Tone => (!c?.enabled ? 'grey' : ({ up: 'green', down: 'red', unknown: 'grey' } as const)[c.state.status])

export function StatusPages({ checks, canEdit }: { checks: Check[]; canEdit: boolean }) {
  const answer = useApi<{ pages: StatusPage[]; can_email: boolean }>('/v1/status-pages')
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<{ id?: string; spec: PageSpec }>()
  const [noticesFor, setNoticesFor] = useState<StatusPage>()
  const pages = answer.data?.pages ?? []
  const remove = async (p: StatusPage) => {
    if (!(await confirmed({ title: `Delete the status page “${p.title}”?`, body: 'Its address stops working.', action: 'Delete' }))) return
    await api(`/v1/status-pages/${p.id}`, {}, { method: 'DELETE' }).then(() => queryClient.invalidateQueries({ queryKey: ['/v1/status-pages'] }), (e: Error) => toast.error(e.message))
  }
  return (
    <Panel title="Status pages" actions={canEdit && checks.length > 0 && <Button size="sm" variant="outline" onClick={() => setEditing({ spec: BLANK })}><Plus /> New status page</Button>}>
      <Once of={[answer]} rows={2}>
        {pages.length === 0 ? (
          <Empty slim title="None yet">A page anyone can open, with the checks you choose under names you give them: how each stands now, and its last 90 days. Addresses, errors and times stay private.</Empty>
        ) : (
          <ul className="divide-y">
            {pages.map(({ id, subscribers, ...p }) => (
              <li key={id} className="grid grid-cols-[minmax(0,1fr)] gap-3 py-4 first:pt-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
                  <div className="min-w-0 flex-1 basis-44">
                    <div className="truncate font-semibold">{p.title}</div>
                    <div className="text-sm text-muted-foreground">{p.components.length} {p.components.length === 1 ? 'check' : 'checks'}{p.subscriptions && `, ${subscribers} ${subscribers === 1 ? 'subscriber' : 'subscribers'}`}</div>
                  </div>
                  {canEdit && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => setNoticesFor({ id, subscribers, ...p })}>Incidents and maintenance</Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild><Button variant="outline" size="icon-sm" aria-label={`More for ${p.title}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setEditing({ id, spec: { title: p.title, slug: p.slug, description: p.description, components: p.components, subscriptions: p.subscriptions, domain: p.domain ?? '' } })}><Pencil /> Edit</DropdownMenuItem>
                          <DropdownMenuItem variant="destructive" onSelect={() => remove({ id, subscribers, ...p })}><Trash2 /> Delete</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  )}
                </div>
                <Address url={`${location.origin}/status/${p.slug}`} label={`the address of ${p.title}`} />
                {p.domain && <Address url={`https://${p.domain}`} label={`the domain of ${p.title}`} />}
                <div className="flex flex-wrap gap-x-5 gap-y-1.5">
                  {p.components.map((c) => <State key={c.check_id} tone={lightOf(checks.find((x) => x.id === c.check_id))}>{c.name}</State>)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Once>
      {editing && <PageDialog id={editing.id} initial={editing.spec} checks={checks} canEmail={answer.data?.can_email ?? false} onClose={() => setEditing(undefined)} />}
      {noticesFor && <NoticesDialog page={noticesFor} onClose={() => setNoticesFor(undefined)} />}
    </Panel>
  )
}

function PageDialog({ id, initial, checks, canEmail, onClose }: { id?: string; initial: PageSpec; checks: Check[]; canEmail: boolean; onClose: () => void }) {
  const [p, setP] = useState(initial)
  const [slugTouched, setSlugTouched] = useState(!!id)
  const [busy, setBusy] = useState(false)
  const queryClient = useQueryClient()
  const set = (change: Partial<PageSpec>) => setP({ ...p, ...change })
  const save = async () => {
    setBusy(true)
    try {
      await api(id ? `/v1/status-pages/${id}` : '/v1/status-pages', {}, { method: id ? 'PUT' : 'POST', body: p })
      await queryClient.invalidateQueries({ queryKey: ['/v1/status-pages'] })
      toast.success(id ? 'Status page saved' : `Status page live at /status/${p.slug}`)
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Frame
      title={id ? 'Edit the status page' : 'New status page'}
      says="Anyone with its address can open it, without signing in."
      className="sm:max-w-2xl"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || !p.title.trim() || p.slug.length < 3 || !p.components.length}>{id ? 'Save page' : 'Publish page'}</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title">
          <Input value={p.title} autoFocus maxLength={120} placeholder="Acme status" aria-label="Title" onChange={(e) => set({ title: e.target.value, ...(!slugTouched && { slug: slugOf(e.target.value) }) })} />
        </Field>
        <Field label="Address" hint={<span className="break-all">{location.origin}/status/{p.slug || '…'}</span>}>
          <Input value={p.slug} maxLength={50} placeholder="acme" aria-label="Address" onChange={(e) => { setSlugTouched(true); set({ slug: slugOf(e.target.value) }) }} />
        </Field>
        <Field label="What it shows" hint="Under the names you give here. Visitors never see a check's address, errors or times." className="sm:col-span-2">
          <ul className="scrollbar-thin max-h-64 divide-y overflow-y-auto rounded-xl bg-panel px-4">
            {checks.map((c) => {
              const shown = p.components.find((x) => x.check_id === c.id)
              return (
                <li key={c.id} className="flex min-h-12 items-center gap-3">
                  <span className={shown ? 'w-2/5 truncate' : 'min-w-0 flex-1 truncate'}>{c.name}</span>
                  {shown && <Input value={shown.name} maxLength={120} aria-label={`Public name for ${c.name}`} onChange={(e) => set({ components: p.components.map((x) => (x === shown ? { ...x, name: e.target.value } : x)) })} className="h-8 flex-1" />}
                  <Switch on={!!shown} onChange={() => set({ components: shown ? p.components.filter((x) => x !== shown) : [...p.components, { check_id: c.id, name: c.name }] })} label={`Show ${c.name}`} />
                </li>
              )
            })}
          </ul>
        </Field>
        <Field label="A line under the title (optional)" className="sm:col-span-2">
          <Input value={p.description} maxLength={500} placeholder="Live status of the Acme API and website" aria-label="A line under the title" onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <div className="flex items-start justify-between gap-6 sm:col-span-2">
          <div>
            <div className="text-sm font-medium">Let visitors subscribe by email</div>
            <p className="max-w-[60ch] text-sm text-pretty text-muted-foreground">
              {canEmail ? 'They hear about the incidents and maintenance you post, not about every failed check. Each address confirms first, and every email has a link to stop them.' : 'Needs email on this server: set SMTP_URL and OPKLAR_PUBLIC_URL on the query API.'}
            </p>
          </div>
          <Switch on={p.subscriptions} disabled={!canEmail} onChange={(subscriptions) => set({ subscriptions })} label="Let visitors subscribe by email" />
        </div>
        <Folded open={!!initial.domain} className="sm:col-span-2">
          <Field label="A domain of your own" hint={`Point it at this server (a CNAME to ${location.hostname}) and give it HTTPS where Opklar's own address gets it, at your proxy or load balancer. Visitors there see this page and nothing else.`}>
            <Input value={p.domain ?? ''} maxLength={253} placeholder="status.example.com" aria-label="A domain of your own" onChange={(e) => set({ domain: e.target.value.trim().toLowerCase() })} />
          </Field>
        </Folded>
      </div>
    </Frame>
  )
}

// ---------- incidents and maintenance ----------

type IncidentStatus = 'investigating' | 'identified' | 'monitoring' | 'resolved'
type Notice = {
  id: string
  kind: 'incident' | 'maintenance'
  title: string
  impact?: 'minor' | 'major'
  components: string[]
  starts_at?: string
  ends_at?: string
  /** Maintenance that comes round again; starts_at and ends_at are then its occurrence under way or next. */
  repeat?: 'none' | 'daily' | 'weekly'
  created_at: string
  updates: { at: string; status?: IncidentStatus; message: string }[]
}
const STATUSES: { value: IncidentStatus; label: string }[] = [
  { value: 'investigating', label: 'Investigating' },
  { value: 'identified', label: 'Identified' },
  { value: 'monitoring', label: 'Monitoring' },
  { value: 'resolved', label: 'Resolved' },
]
const labelOf = (s?: IncidentStatus) => STATUSES.find((x) => x.value === s)?.label
const latest = (n: Notice) => n.updates.findLast((u) => u.status)?.status ?? 'investigating'
const isOpen = (n: Notice) => (n.kind === 'incident' ? latest(n) !== 'resolved' : Date.parse(n.ends_at!) > Date.now())

/** What a status page tells the public beyond its checks: incidents with their updates, and planned maintenance. */
function NoticesDialog({ page, onClose }: { page: StatusPage; onClose: () => void }) {
  const path = `/v1/status-pages/${page.id}/notices`
  const answer = useApi<{ notices: Notice[] }>(path)
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<'list' | 'incident' | 'maintenance'>('list')
  const [busy, setBusy] = useState(false)
  const blank = { title: '', impact: 'minor' as 'minor' | 'major', status: 'investigating' as IncidentStatus, message: '', components: [] as string[], starts: toField(Date.now() + 86_400_000), ends: toField(Date.now() + 90_000_000), every: { repeat: 'none', until: '' } as RepeatValue }
  const [form, setForm] = useState(blank)
  const set = (change: Partial<typeof blank>) => setForm({ ...form, ...change })
  const notices = [...(answer.data?.notices ?? [])].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.created_at.localeCompare(a.created_at))
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await fn()
      await queryClient.invalidateQueries({ queryKey: [path] })
      toast.success(done)
      return true
    } catch (e) {
      toast.error((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }
  const { title, message, components } = form
  const create = async () => {
    const body = mode === 'incident' ? { kind: 'incident', title, impact: form.impact, status: form.status, message, components } : { kind: 'maintenance', title, message, components, starts_at: iso(fromField(form.starts)), ends_at: iso(fromField(form.ends)), ...repeatBody(form.every) }
    if (!(await run(() => api(path, {}, { method: 'POST', body }), mode === 'incident' ? 'Incident posted on the status page' : 'Maintenance scheduled'))) return
    setForm(blank)
    setMode('list')
  }
  const remove = async (n: Notice) => (await confirmed({ title: `Remove “${n.title}”?`, body: 'Visitors of the status page no longer see it.', action: 'Remove' })) && run(() => api(`${path}/${n.id}`, {}, { method: 'DELETE' }), 'Removed')

  if (mode === 'list')
    return (
      <Frame
        title="Incidents and maintenance"
        says={`What you post shows on ${page.title} at once. While maintenance lasts, nobody is told when one of its checks goes down.`}
        className="sm:max-w-2xl"
        onClose={onClose}
        footer={
          <>
            <Button variant="outline" onClick={() => setMode('maintenance')}>Plan maintenance</Button>
            <Button onClick={() => setMode('incident')}>Declare an incident</Button>
          </>
        }
      >
        <Once of={[answer]} rows={3}>
          {notices.length === 0 ? (
            <Empty title="Nothing posted yet">Tell visitors what is going on before they ask.</Empty>
          ) : (
            <ul className="divide-y">
              {notices.map((n) => (
                <NoticeItem key={n.id} notice={n} names={new Map(page.components.map((c) => [c.check_id, c.name]))} busy={busy} onUpdate={(status, text) => run(() => api(`${path}/${n.id}/updates`, {}, { method: 'POST', body: { status, message: text } }), 'Update posted')} onDelete={() => remove(n)} />
              ))}
            </ul>
          )}
        </Once>
      </Frame>
    )
  const incident = mode === 'incident'
  // As the fields write them, two times compare as words do.
  const backwards = !!form.starts && !!form.ends && form.ends <= form.starts
  return (
    <Frame
      title={incident ? 'Declare an incident' : 'Plan maintenance'}
      says={incident ? `It shows on ${page.title} as soon as you post it.` : `It shows on ${page.title} ahead of time. While it lasts, nobody is told when one of its checks goes down.`}
      className="sm:max-w-2xl"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={() => setMode('list')}>Back</Button>
          <Button onClick={create} disabled={busy || !title.trim() || !message.trim() || (!incident && (!form.starts || !form.ends || backwards))}>{incident ? 'Post incident' : 'Schedule maintenance'}</Button>
        </>
      }
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Field label="Title">
          <Input value={title} autoFocus maxLength={200} aria-label="Title" placeholder={incident ? 'Payments are failing for some cards' : 'Database upgrade'} onChange={(e) => set({ title: e.target.value })} />
        </Field>
        <Field label={incident ? 'What is happening' : 'What will happen'}>
          <Textarea value={message} maxLength={2000} rows={3} aria-label="What visitors read" placeholder={incident ? 'We are looking into failed card payments. Other payment methods work.' : 'The database moves to a new version. Payments may be slow for a few minutes.'} onChange={(e) => set({ message: e.target.value })} />
        </Field>
        <Field label="What it affects (optional)">
          <Pills label="What it affects" options={page.components.map((c) => ({ value: c.check_id, label: c.name }))} value={components} onChange={(v) => set({ components: v })} />
        </Field>
        {incident ? (
          <div className="flex flex-wrap gap-x-6 gap-y-4">
            <Field label="How bad it is"><Segmented label="How bad it is" value={form.impact} onChange={(impact) => set({ impact })} options={[{ value: 'minor', label: 'Partly working' }, { value: 'major', label: 'Down' }]} /></Field>
            <Field label="How far you are"><Segmented label="How far you are" value={form.status} onChange={(status) => set({ status })} options={STATUSES.filter((s) => s.value !== 'resolved')} /></Field>
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Starts, your time"><Input type="datetime-local" aria-label="Starts" value={form.starts} onChange={(e) => set({ starts: e.target.value })} /></Field>
              <Field label="Ends, your time" error={backwards && 'That is before it starts.'}><Input type="datetime-local" aria-label="Ends" value={form.ends} onChange={(e) => set({ ends: e.target.value })} /></Field>
            </div>
            <RepeatFields value={form.every} onChange={(v) => set({ every: v })} />
          </>
        )}
      </div>
    </Frame>
  )
}

function NoticeItem({ notice: n, names, busy, onUpdate, onDelete }: { notice: Notice; names: Map<string, string>; busy: boolean; onUpdate: (status: IncidentStatus | undefined, message: string) => Promise<boolean>; onDelete: () => void }) {
  const open = isOpen(n)
  const incident = n.kind === 'incident'
  const [status, setStatus] = useState<IncidentStatus>(latest(n) === 'investigating' ? 'identified' : latest(n) === 'identified' ? 'monitoring' : 'resolved')
  const [message, setMessage] = useState('')
  const planned = !incident && Date.now() < Date.parse(n.starts_at!)
  const tone: Tone = !open || planned ? (incident ? 'green' : 'grey') : n.impact === 'major' ? 'red' : 'amber'
  const affects = n.components.map((c) => names.get(c) ?? 'a check that is gone').join(', ')
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] gap-3 py-4 first:pt-0">
      <div className="flex items-start gap-2.5">
        <Lamp tone={tone} className="mt-[5.5px]" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-pretty">{n.title}</div>
          <div className="text-sm text-pretty text-muted-foreground">
            {incident ? labelOf(latest(n)) : planned ? 'Scheduled' : open ? 'Going on now' : 'Done'}
            {!incident && `, ${between(n.starts_at!, n.ends_at!)}`}
            {everyText(n.repeat) && `, ${everyText(n.repeat)}`}
            {affects && `, affects ${affects}`}
          </div>
        </div>
        <Button size="icon-sm" variant="ghost" className="-mt-1 text-muted-foreground" aria-label={`Remove ${n.title}`} onClick={onDelete}><Trash2 /></Button>
      </div>
      <ol className="grid gap-2.5 pl-[19px]">
        {[...n.updates].reverse().map((u) => (
          <li key={u.at}>
            <span className="text-sm text-muted-foreground">{labelOf(u.status) ?? 'Update'}, {ago(u.at)}</span>
            <p className="text-pretty whitespace-pre-wrap">{u.message}</p>
          </li>
        ))}
      </ol>
      {open && (
        <form
          className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl bg-panel p-3 sm:ml-[19px]"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await onUpdate(incident ? status : undefined, message)) setMessage('')
          }}
        >
          {incident && <Segmented label="How far you are" value={status} onChange={setStatus} options={STATUSES} />}
          <div className="flex gap-2">
            <Input value={message} maxLength={2000} aria-label="An update for visitors" placeholder={incident ? 'What changed' : 'An update on the work'} onChange={(e) => setMessage(e.target.value)} />
            <Button type="submit" variant="outline" className="bg-raised" disabled={busy || !message.trim()}>Post update</Button>
          </div>
        </form>
      )}
    </li>
  )
}
