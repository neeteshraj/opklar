// Settings: who did what (Audit log), and what is recorded and when sign-ins end by themselves (Security).
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useMemo, useState } from 'react'
import { FilterBar, FilterMenu, FilterPill } from '@/components/filters'
import { Check, ChevronDown, Download, ScrollText } from '@/components/icons'
import { DataTable, Empty, Group, GroupRow, Lamp, Once, Segmented, State, Switch } from '@/components/kit'
import { Column, OWNER_ONLY, SaveBar, Section } from '@/components/settings-section'
import { Facts, KeyValues, SheetPart, SideSheet } from '@/components/side-sheet'
import { Button } from '@/components/ui/button'
import { Command, CommandItem, CommandList } from '@/components/ui/command'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { FIELD } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, useApi } from '@/lib/api'
import { formatTime } from '@/lib/display'
import { compact } from '@/lib/format'
import { useAccount, useCurrentProject } from '@/lib/session'
import { device, readable, told } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { Command as Primitive } from 'cmdk'

type Entry = {
  at: string
  actor_kind: 'user' | 'api_key' | 'anonymous'
  actor_id: string
  actor_email: string
  action: string
  target: string
  fields: string[]
  status: number
  outcome: 'ok' | 'denied' | 'failed'
  ip: string
  user_agent: string
}
type Row = Entry & { id: string; words: string; who: string; about: string }

const DAY = 86_400_000
const RANGES = { '24h': ['Last 24 hours', DAY], '7d': ['Last 7 days', 7 * DAY], '30d': ['Last 30 days', 30 * DAY], '90d': ['Last 90 days', 90 * DAY], '1y': ['Last year', 365 * DAY] } as const
type Range = keyof typeof RANGES
const OUTCOME = { ok: 'Allowed', denied: 'Refused', failed: 'Failed' } as const
const TONE = { denied: 'amber', failed: 'red' } as const
const LIMIT = 2000

const targetOf = (e: Entry) => (e.target ? (JSON.parse(e.target) as Record<string, string>) : {})
/** What an entry is told by: the person's address or the key's id, which is also what the server finds it with. */
const actorOf = (e: Entry) => e.actor_email || e.actor_id
const many = (n: number, one: string, more: string) => `${n.toLocaleString()} ${n === 1 ? one : more}`
const tally = (list: string[]) => [...list.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
function download(entries: Entry[], name: string) {
  const head = ['at', 'actor_kind', 'actor_id', 'actor_email', 'action', 'target', 'fields', 'status', 'outcome', 'ip', 'user_agent']
  const lines = entries.map((e) => [e.at, e.actor_kind, e.actor_id, e.actor_email, e.action, e.target, e.fields.join(' '), String(e.status), e.outcome, e.ip, e.user_agent].map(csvCell).join(','))
  const url = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' }))
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  URL.revokeObjectURL(url)
}

/** The audit trail: a project's, or (for the server's owner) sign-ins and server settings, which belong to no project. */
export function AuditLog({ owner, project }: { owner: boolean; project: boolean }) {
  const [scope, setScope] = useState<'project' | 'server'>(project ? 'project' : 'server')
  const [range, setRange] = useState<Range>('7d')
  const [outcome, setOutcome] = useState<string>()
  const [who, setWho] = useState<string>()
  const [what, setWhat] = useState<string>()
  const [chosen, setChosen] = useState<string>()
  const [to] = useState(() => Date.now())
  const path = scope === 'server' ? '/v1/audit/server' : '/v1/audit'
  const window = { from: new Date(to - RANGES[range][1]).toISOString(), to: new Date(to + 60_000).toISOString(), limit: LIMIT }
  // All of it names what one can filter by; without a filter it is the same answer.
  const all = useApi<{ entries: Entry[] }>(path, window)
  const actions = new Set(all.data?.entries.map((e) => e.action).filter((a) => told(a) === what))
  const answer = useApi<{ entries: Entry[] }>(path, { ...window, outcome, actor: who, action: actions.size === 1 ? [...actions][0] : undefined })

  // Names in the place of the ids the trail holds, for the people and keys of this project.
  const id = useCurrentProject()?.id
  const members = useApi<{ members: { id: string; email: string; name: string }[] }>(id ? `/v1/projects/${id}/members` : null).data?.members
  const keys = useApi<{ keys: { id: string; name: string }[] }>(id ? `/v1/projects/${id}/keys` : null).data?.keys
  const names = useMemo(() => new Map([...(members ?? []).flatMap((m) => [[m.id, m.name], [m.email, m.name]] as const), ...(keys ?? []).map((k) => [k.id, k.name] as const)]), [members, keys])
  const nameOf = (actor: string) => names.get(actor) ?? (actor.includes('@') ? actor : `API key ${actor}`)

  const rows = (answer.data?.entries ?? []).flatMap((e, i): Row[] => {
    if (what && told(e.action) !== what) return []
    const about = Object.entries(targetOf(e)).flatMap(([k, v]) => (k === 'project' ? [] : (names.get(v) ?? (readable(v) ? v : [])))).join(', ')
    // Several can happen in the same millisecond, so each is told apart by its place in the answer too.
    return [{ ...e, id: `${e.at} ${i}`, words: told(e.action, e.outcome === 'ok'), who: actorOf(e) ? nameOf(actorOf(e)) : 'Not signed in', about }]
  })
  const refused = rows.filter((r) => r.outcome === 'denied').length
  const filtered = !!(who || what || outcome)
  const entry = rows.find((r) => r.id === chosen)
  const choices = (of: (e: Entry) => string) => tally((all.data?.entries ?? []).map(of).filter(Boolean))
  const acted = new Map(choices(actorOf))

  return (
    <Section
      id="audit"
      state={rows.length > 0 && (rows.length === LIMIT ? `The newest ${LIMIT.toLocaleString()} entries` : `${many(rows.length, 'entry', 'entries')}${refused ? `, ${refused} refused` : ''}`)}
      lead="Who changed what, who signed in, and what was refused. Nobody can change or delete an entry."
      actions={
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="sm" variant="outline">{RANGES[range][0]} <ChevronDown className="size-3 text-muted-foreground" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {Object.entries(RANGES).map(([k, [label]]) => <DropdownMenuCheckboxItem key={k} checked={k === range} onSelect={() => setRange(k as Range)}>{label}</DropdownMenuCheckboxItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" variant="outline" disabled={!rows.length} onClick={() => download(rows, `opklar-audit-${scope}-${new Date().toISOString().slice(0, 10)}.csv`)}><Download /> Export CSV</Button>
        </>
      }
      sheet={entry && <EntrySheet entry={entry} onClose={() => setChosen(undefined)} />}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
        <FilterBar>
          {owner && project && <Segmented label="Whose entries" value={scope} onChange={(s) => (setScope(s), setWho(undefined), setWhat(undefined), setChosen(undefined))} options={[{ value: 'project', label: 'This project' }, { value: 'server', label: 'Sign-ins and server' }]} />}
          <FilterMenu single label="Outcome" value={outcome ? [outcome] : []} onChange={(v) => setOutcome(v?.[0])} options={(['denied', 'failed', 'ok'] as const).map((o) => ({ value: o, label: OUTCOME[o], count: (all.data?.entries ?? []).filter((e) => e.outcome === o).length }))} />
          <WhoFilter value={who} onChange={setWho} nameOf={nameOf} options={[...new Set([...acted.keys(), ...(scope === 'project' ? [...(members ?? []).map((m) => m.email), ...(keys ?? []).map((k) => k.id)] : [])])].map((a) => [a, acted.get(a) ?? 0])} />
          <FilterMenu single label="Change" value={what ? [what] : []} onChange={(v) => setWhat(v?.[0])} options={choices((e) => told(e.action)).map(([value, count]) => ({ value, count }))} />
        </FilterBar>
        <Once of={[answer]} rows={10}>
          {/* The row whose details stand beside the list. */}
          <div className="[&_tr:has([data-chosen])>td]:bg-row-hover">
            <DataTable
              rows={rows}
              rowKey={(r) => r.id}
              initialSort={{ key: 'at', desc: true }}
              onRowClick={(r) => setChosen(r.id === chosen ? undefined : r.id)}
              empty={<Empty icon={<ScrollText />} title={filtered ? 'Nothing like that in this time' : 'Nothing recorded in this time'}>{filtered ? 'Take a filter away, or look further back.' : 'Changes, sign-ins and refused requests appear here as they happen.'}</Empty>}
              columns={[
                {
                  key: 'action',
                  header: 'What',
                  sort: (r) => r.words,
                  cell: (r) => <span data-chosen={r.id === chosen || undefined} className="block max-w-[52ch] truncate">{r.words}{r.about && <span className="font-normal text-muted-foreground">, {r.about}</span>}</span>,
                },
                { key: 'actor', header: 'Who', sort: (r) => r.who, cell: (r) => <span title={actorOf(r)} className="block max-w-[28ch] truncate">{r.who}</span> },
                { key: 'outcome', header: 'Outcome', sort: (r) => r.outcome, cell: (r) => (r.outcome === 'ok' ? OUTCOME.ok : <State tone={TONE[r.outcome]} className="text-foreground">{OUTCOME[r.outcome]}</State>) },
                { key: 'ip', header: 'From', sort: (r) => r.ip, cell: (r) => <span className="num" title={r.user_agent}>{r.ip}</span> },
                { key: 'at', header: 'When', align: 'right', sort: (r) => r.at, cell: (r) => formatTime(new Date(r.at), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) },
              ]}
            />
          </div>
        </Once>
        <p className="max-w-[46rem] text-sm text-pretty text-muted-foreground">Entries are kept for 400 days. Of what was sent they hold only the names of the fields, never what was in them, so no passwords, keys or personal data.</p>
      </div>
    </Section>
  )
}

/** Whose entries: picked from those in the list, or typed, for someone who has left and whose entries are older than it. */
function WhoFilter({ value, options, onChange, nameOf }: { value?: string; options: [actor: string, count: number][]; onChange: (actor?: string) => void; nameOf: (actor: string) => string }) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const wanted = typed.trim()
  const found = options.filter(([a]) => `${nameOf(a)} ${a}`.toLowerCase().includes(wanted.toLowerCase()))
  const item = (actor: string, children: ReactNode) => (
    <CommandItem key={actor} value={actor} onSelect={() => (onChange(actor === value ? undefined : actor), setTyped(''), setOpen(false))} aria-checked={actor === value} className="min-h-8 gap-2 px-2.5 text-sm">
      <span className="grid size-4 shrink-0 place-items-center">{actor === value && <Check />}</span>
      {children}
    </CommandItem>
  )
  return (
    <FilterPill label="Person or key" on={value && nameOf(value)} open={open} onOpenChange={setOpen} onClear={() => onChange(undefined)}>
      <Command loop shouldFilter={false}>
        <Primitive.Input value={typed} onValueChange={setTyped} placeholder="Name, email or key id" aria-label="Find a person or key" className={cn(FIELD, 'mb-1.5 h-8 px-3 text-sm')} />
        <CommandList className="p-0">
          {found.map(([a, count]) => item(a, <><span className="min-w-0 flex-1 truncate">{nameOf(a)}</span><span className="num text-xs text-muted-foreground">{compact(count)}</span></>))}
          {wanted && !found.some(([a]) => a === wanted) && item(wanted, <span className="min-w-0 truncate">All by {wanted}</span>)}
        </CommandList>
      </Command>
    </FilterPill>
  )
}

/** All that is known about one entry: first in words, then as it was recorded. */
function EntrySheet({ entry: e, onClose }: { entry: Row; onClose: () => void }) {
  return (
    <SideSheet label="Entry" title={e.words} note={formatTime(new Date(e.at), { dateStyle: 'long', timeStyle: 'medium' })} onClose={onClose}>
      <Facts
        rows={[
          ['Who', e.who],
          e.actor_kind === 'user' && e.who !== e.actor_email && ['Email', e.actor_email],
          e.about && ['On', e.about],
          ['Outcome', <span key="o" className="inline-flex items-center gap-2">{e.outcome !== 'ok' && <Lamp tone={TONE[e.outcome]} />}{OUTCOME[e.outcome]}, status {e.status}</span>],
          ['From', `${e.ip}, ${device(e.user_agent)}`],
        ]}
      />
      {e.fields.length > 0 && <SheetPart title="Fields it set"><p className="font-mono text-xs leading-5 [overflow-wrap:anywhere]">{e.fields.join(', ')}</p></SheetPart>}
      <SheetPart title="As recorded">
        <KeyValues entries={[['request', e.action], ...Object.entries(targetOf(e)), ...(e.actor_id ? [['actor', e.actor_id] as [string, string]] : []), ['user agent', e.user_agent]]} />
      </SheetPart>
    </SideSheet>
  )
}

type Limits = { audit_reads: boolean; idle_minutes: number | null; session_hours: number; require_2fa: boolean }
const IDLE = [15, 30, 60, 240]
const LIFETIME = [8, 24, 72, 168]
const NEVER = 'never'
const span = (minutes: number) => (minutes % 1440 === 0 ? many(minutes / 1440, 'day', 'days') : minutes % 60 === 0 ? many(minutes / 60, 'hour', 'hours') : `${minutes} minutes`)

/** What the whole server asks of a sign-in, and what its audit log holds. */
export function SecuritySettings() {
  const answer = useApi<Limits & { can_edit: boolean }>('/v1/server/security')
  const own = useAccount().data?.user.two_factor
  const queryClient = useQueryClient()
  const [changes, setChanges] = useState<Partial<Limits>>({})
  const saved = answer.data
  const edit = saved?.can_edit ?? false
  const draft: Limits | undefined = saved && { audit_reads: saved.audit_reads, idle_minutes: saved.idle_minutes, session_hours: saved.session_hours, require_2fa: saved.require_2fa, ...changes }
  const set = (c: Partial<Limits>) => setChanges({ ...changes, ...c })
  const save = async () => {
    await api('/v1/server/security', {}, { method: 'PUT', body: draft })
    await Promise.all(['/v1/server/security', 'auth-config'].map((k) => queryClient.invalidateQueries({ queryKey: [k] })))
    setChanges({})
  }
  // A length set through the API may be none of the usual ones: it stays in the list.
  const steps = (usual: number[], now: number | null) => [...new Set([...usual, ...(now === null ? [] : [now])])].sort((a, b) => a - b)
  return (
    <Section
      id="security"
      state={saved && `Two-factor sign-in is ${saved.require_2fa ? 'required' : 'up to each person'}`}
      lead={saved && !edit ? `What this server asks of everyone who signs in. ${OWNER_ONLY}` : 'What this server asks of everyone who signs in, and what its audit log holds.'}
    >
      <Column>
        <Once of={[answer]} rows={5}>
          {saved && draft && (
            <>
              <Group title="Two-factor sign-in">
                <GroupRow label="Require it for everyone" hint={<>A code from an app at every sign-in, after the password. Whoever has none yet sets it up before the console opens.{edit && !own && !saved.require_2fa && <> First turn it on for <Link to="/settings" search={{ section: 'account' }} className="text-primary">your own account</Link>.</>}</>}>
                  <Switch on={draft.require_2fa} disabled={!edit || (!own && !saved.require_2fa)} onChange={(require_2fa) => set({ require_2fa })} label="Require it for everyone" />
                </GroupRow>
              </Group>
              <Group title="Automatic sign-out">
                <GroupRow label="When left unused" hint="A browser nobody has used for this long is signed out, give or take five minutes.">
                  <Select value={draft.idle_minutes === null ? NEVER : String(draft.idle_minutes)} disabled={!edit} onValueChange={(v) => set({ idle_minutes: v === NEVER ? null : Number(v) })}>
                    <SelectTrigger className="w-36" aria-label="When left unused"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NEVER}>Never</SelectItem>
                      {steps(IDLE, saved.idle_minutes).map((m) => <SelectItem key={m} value={String(m)}>{span(m)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </GroupRow>
                <GroupRow label="At the latest" hint="A sign-in ends this long after it began, however much it is used. A shorter time also ends older ones.">
                  <Select value={String(draft.session_hours)} disabled={!edit} onValueChange={(v) => set({ session_hours: Number(v) })}>
                    <SelectTrigger className="w-36" aria-label="At the latest"><SelectValue /></SelectTrigger>
                    <SelectContent>{steps(LIFETIME, saved.session_hours).map((h) => <SelectItem key={h} value={String(h)}>{span(h * 60)}</SelectItem>)}</SelectContent>
                  </Select>
                </GroupRow>
              </Group>
              <Group title="Audit log" note="Changes, sign-ins and refused requests are always recorded.">
                <GroupRow label="Record reads of data too" hint="For telemetry that can hold health or other regulated data: HIPAA expects access to it to be logged. The log grows much faster.">
                  <Switch on={draft.audit_reads} disabled={!edit} onChange={(audit_reads) => set({ audit_reads })} label="Record reads of data too" />
                </GroupRow>
              </Group>
              <SaveBar changed={(Object.keys(changes) as (keyof Limits)[]).some((k) => changes[k] !== saved[k])} onUndo={() => setChanges({})} onSave={save} />
            </>
          )}
        </Once>
      </Column>
    </Section>
  )
}
