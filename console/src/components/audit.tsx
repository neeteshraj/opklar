import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Download, ScrollText } from '@/components/icons'
import { type Column, DataTable, Empty, ErrorBox, Loading, Panel, Segmented, Switch } from '@/components/kit'
import { Step } from '@/components/retention'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'
import { formatTime } from '@/lib/display'
import { cn } from '@/lib/utils'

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
type Security = { audit_reads: boolean; idle_minutes: number | null; session_hours: number; require_2fa: boolean; can_edit: boolean }

const RANGES = { '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000, '90d': 90 * 86_400_000, '1y': 365 * 86_400_000 } as const
type Range = keyof typeof RANGES

/** "PUT /v1/alerts/:id" in words a reviewer reads, keeping the raw form in the title. */
function describe(action: string) {
  const [method, path = ''] = action.split(' ')
  const what = path
    .replace(/^\/v1\//, '')
    .split('/')
    .filter((p) => p && !p.startsWith(':'))
    .join(' › ')
  const verb = { GET: 'Read', POST: 'Created', PUT: 'Changed', DELETE: 'Deleted' }[method ?? ''] ?? method
  if (path === '/v1/auth/signin') return 'Signed in'
  if (path === '/v1/auth/signout') return 'Signed out'
  if (path === '/v1/auth/signup') return 'Signed up'
  return `${verb} ${what}`
}

const actor = (e: Entry) => e.actor_email || (e.actor_kind === 'api_key' ? `API key ${e.actor_id}` : e.actor_id || 'Not signed in')

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
function download(entries: Entry[], name: string) {
  const head = ['at', 'actor_kind', 'actor_id', 'actor_email', 'action', 'target', 'fields', 'status', 'outcome', 'ip', 'user_agent']
  const lines = entries.map((e) => [e.at, e.actor_kind, e.actor_id, e.actor_email, e.action, e.target, e.fields.join(' '), String(e.status), e.outcome, e.ip, e.user_agent].map(csvCell).join(','))
  const url = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click()
  URL.revokeObjectURL(url)
}

const COLUMNS: Column<Entry>[] = [
  { key: 'at', header: 'When', cell: (e) => <span className="num whitespace-nowrap text-muted-foreground">{formatTime(new Date(e.at), { dateStyle: 'medium', timeStyle: 'medium' })}</span>, sort: (e) => e.at, width: '170px' },
  { key: 'actor', header: 'Who', cell: (e) => <span className="truncate">{actor(e)}</span>, sort: actor },
  {
    key: 'action',
    header: 'What',
    cell: (e) => (
      <span className="grid min-w-0" title={e.action}>
        <span className="truncate">{describe(e.action)}</span>
        {(e.target || e.fields.length > 0) && (
          <span className="num truncate text-[11.5px] text-faint">
            {e.target && Object.values(JSON.parse(e.target) as Record<string, string>).join(' / ')}
            {e.target && e.fields.length > 0 && ' · '}
            {e.fields.length > 0 && `set ${e.fields.join(', ')}`}
          </span>
        )}
      </span>
    ),
    sort: (e) => e.action,
  },
  {
    key: 'outcome',
    header: 'Outcome',
    cell: (e) => (
      <span className={cn('num inline-flex items-center gap-1.5 text-[12px]', e.outcome === 'ok' ? 'text-muted-foreground' : e.outcome === 'denied' ? 'text-warn' : 'text-error')}>
        <i className={cn('size-1.5 rounded-full', e.outcome === 'ok' ? 'bg-ok' : e.outcome === 'denied' ? 'bg-warn' : 'bg-error')} />
        {e.outcome === 'ok' ? 'Allowed' : e.outcome === 'denied' ? 'Refused' : 'Failed'} · {e.status}
      </span>
    ),
    sort: (e) => e.outcome,
    width: '130px',
  },
  { key: 'ip', header: 'From', cell: (e) => <span className="num text-muted-foreground" title={e.user_agent}>{e.ip}</span>, sort: (e) => e.ip, width: '140px' },
]

/** The audit trail: a project's, or (for the server's owner) sign-ins and server settings, which belong to no project. */
export function AuditLog({ owner, project }: { owner: boolean; project: boolean }) {
  const [scope, setScope] = useState<'project' | 'server'>(project ? 'project' : 'server')
  const [range, setRange] = useState<Range>('7d')
  const [outcome, setOutcome] = useState<'' | Entry['outcome']>('')
  const [who, setWho] = useState('')
  const [to] = useState(() => Date.now())
  const { data, error, isLoading } = useApi<{ entries: Entry[] }>(scope === 'server' ? '/v1/audit/server' : '/v1/audit', {
    from: new Date(to - RANGES[range]).toISOString(),
    to: new Date(to + 60_000).toISOString(),
    outcome: outcome || undefined,
    actor: who.trim() || undefined,
    limit: 2000,
  })
  const entries = data?.entries ?? []

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {owner && project && <Segmented label="Whose entries" value={scope} onChange={setScope} options={[{ value: 'project', label: 'This project' }, { value: 'server', label: 'Sign-ins and server' }]} />}
        <Segmented label="Period" value={range} onChange={setRange} options={Object.keys(RANGES).map((r) => ({ value: r as Range, label: r }))} />
        <Segmented label="Outcome" value={outcome} onChange={setOutcome} options={[{ value: '', label: 'All' }, { value: 'denied', label: 'Refused' }, { value: 'failed', label: 'Failed' }]} />
        <Input value={who} onChange={(e) => setWho(e.target.value)} placeholder="Who: email, user or key id" className="h-7 w-56 text-[12.5px]" aria-label="Filter by who" />
        <Button size="sm" variant="outline" className="ml-auto h-7" disabled={!entries.length} onClick={() => download(entries, `oriel-audit-${scope}-${new Date().toISOString().slice(0, 10)}.csv`)}>
          <Download className="size-3.5" /> Export CSV
        </Button>
      </div>
      <ErrorBox error={error} />
      <Panel title={`${entries.length.toLocaleString()} ${entries.length === 2000 ? 'newest entries' : entries.length === 1 ? 'entry' : 'entries'}`} bodyClassName="p-0">
        {isLoading ? (
          <Loading rows={8} />
        ) : (
          <DataTable
            rows={entries}
            columns={COLUMNS}
            rowKey={(e) => `${e.at}${e.actor_id}${e.action}${e.ip}`}
            initialSort={{ key: 'at', desc: true }}
            empty={
              <Empty icon={<ScrollText className="size-5" />} title="Nothing recorded in this period">
                Changes, sign-ins and refused requests appear here as they happen.
              </Empty>
            }
          />
        )}
      </Panel>
      <p className="text-[12px] text-muted-foreground">
        Request bodies are never recorded, only the names of the fields a change set, so passwords, keys and personal data stay out of the trail. Opklar has no way to change or delete entries; they are kept for 400 days.
      </p>
    </div>
  )
}

const IDLE = [15, 30, 60, 240] as const
const LIFETIME = [8, 24, 72, 168] as const
const hours = (h: number) => (h % 24 === 0 ? `${h / 24} ${h === 24 ? 'day' : 'days'}` : `${h} hours`)

/** What the audit trail records, and when sign-ins end on their own. */
export function SecuritySettings() {
  const { data, error, isLoading } = useApi<Security>('/v1/server/security')
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<Omit<Security, 'can_edit'> | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (data) setDraft({ audit_reads: data.audit_reads, idle_minutes: data.idle_minutes, session_hours: data.session_hours, require_2fa: data.require_2fa })
  }, [data])
  if (isLoading || !draft || !data) return <Loading rows={5} />
  const edit = data.can_edit
  const changed = draft.audit_reads !== data.audit_reads || draft.idle_minutes !== data.idle_minutes || draft.session_hours !== data.session_hours || draft.require_2fa !== data.require_2fa

  return (
    <div className="grid gap-3">
      <ErrorBox error={error} />
      {!edit && <p className="rounded-md border bg-card px-3 py-2 text-[12.5px] text-muted-foreground">These apply to everyone on this server, so only its owner (the first account) can change them.</p>}
      <Panel title="Audit trail" bodyClassName="grid gap-3 p-4">
        <p className="max-w-3xl text-[12.5px] text-muted-foreground">Every change, sign-in, failed sign-in and refused request is always recorded: who, when, from which address, and the outcome.</p>
        <label className="flex max-w-3xl items-start justify-between gap-6">
          <span className="grid gap-0.5">
            <span className="text-[13px] font-medium">Record reads of data too</span>
            <span className="text-[12px] text-muted-foreground">Every page and API query that reads traces, logs, events or people. Turn this on when your telemetry can hold health or other regulated data: HIPAA expects access to it to be logged. The trail grows much faster.</span>
          </span>
          <Switch on={draft.audit_reads} disabled={!edit} onChange={(v) => setDraft({ ...draft, audit_reads: v })} label="Record reads of data" />
        </label>
      </Panel>
      <Panel title="Two-factor sign-in" bodyClassName="grid gap-3 p-4">
        <label className="flex max-w-3xl items-start justify-between gap-6">
          <span className="grid gap-0.5">
            <span className="text-[13px] font-medium">Require it for everyone</span>
            <span className="text-[12px] text-muted-foreground">Everyone signs in with a code from an authenticator app as well as their password. Anyone without it is asked to set it up before the console opens, and API calls with their session are refused until they do. Turn it on for your own account first.</span>
          </span>
          <Switch on={draft.require_2fa} disabled={!edit} onChange={(v) => setDraft({ ...draft, require_2fa: v })} label="Require two-factor sign-in" />
        </label>
      </Panel>
      <Panel title="Automatic sign-out" bodyClassName="divide-y">
        <div className="grid gap-3 px-4 py-4 md:grid-cols-[220px_minmax(0,1fr)]">
          <span className="grid content-start gap-1">
            <span className="text-[13px] font-medium">When left unused</span>
            <span className="text-[12px] text-muted-foreground">A browser nobody has used for this long is signed out, give or take five minutes.</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Step on={draft.idle_minutes === null} disabled={!edit} onClick={() => setDraft({ ...draft, idle_minutes: null })}>Never</Step>
            {IDLE.map((m) => (
              <Step key={m} on={draft.idle_minutes === m} disabled={!edit} onClick={() => setDraft({ ...draft, idle_minutes: m })}>
                {m < 60 ? `${m} minutes` : hours(m / 60)}
              </Step>
            ))}
          </div>
        </div>
        <div className="grid gap-3 px-4 py-4 md:grid-cols-[220px_minmax(0,1fr)]">
          <span className="grid content-start gap-1">
            <span className="text-[13px] font-medium">At the latest</span>
            <span className="text-[12px] text-muted-foreground">However much it is used, a sign-in ends this long after it began.</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {LIFETIME.map((h) => (
              <Step key={h} on={draft.session_hours === h} disabled={!edit} onClick={() => setDraft({ ...draft, session_hours: h })}>
                {hours(h)}
              </Step>
            ))}
          </div>
        </div>
      </Panel>
      {edit && (
        <div className="flex items-center gap-3">
          <Button
            size="sm"
            disabled={!changed || saving}
            onClick={async () => {
              setSaving(true)
              try {
                await api('/v1/server/security', {}, { method: 'PUT', body: draft })
                await queryClient.invalidateQueries({ queryKey: ['/v1/server/security'] })
                toast.success('Security settings saved')
              } catch (e) {
                toast.error(e instanceof Error ? e.message : 'Could not save')
              } finally {
                setSaving(false)
              }
            }}
          >
            Save
          </Button>
          <span className="text-[12px] text-muted-foreground">Shorter limits apply to sessions already open, at their next request.</span>
        </div>
      )}
    </div>
  )
}
