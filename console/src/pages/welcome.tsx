import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SearchField } from '@/components/filters'
import { ArrowRight, BellRing, Check, CursorClick, Gauge, LayoutGrid, type Icon, MonitorPlay, Plus, ScrollText, Ship, Timer, Trash2, Waypoints } from '@/components/icons'
import { CopyButton, Field, Group, GroupRow, Lamp, State } from '@/components/kit'
import { CodeBlock } from '@/components/setup'
import { Logo } from '@/components/sidebar'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api } from '@/lib/api'
import { compact } from '@/lib/format'
import { logoOf } from '@/lib/logos'
import { type ComingFrom, usePreferences, useSavePreferences, type Watch } from '@/lib/preferences'
import { type FreshKey, takeFreshKeys, useAccount, useCurrentProject } from '@/lib/session'
import { CATEGORIES, SOURCES, type Source, type Step } from '@/lib/sources'
import { cn } from '@/lib/utils'

type Config = { ingest_url: string; grpc_url: string }
type Usage = { days: { day: string; spans: number; logs: number; metric_points: number; events: number }[]; services: { spans: { service: string; count: number }[]; logs: { service: string; count: number }[] } }

const STEPS = [
  { label: 'Your project', detail: 'Its name, and what to watch' },
  { label: 'Connect data', detail: 'One guide, the first data' },
  { label: 'Your team', detail: 'A link for each of them' },
  { label: 'Ready', detail: 'Where to look first' },
] as const

const WATCH: { value: Watch; title: string; detail: string; icon: Icon }[] = [
  { value: 'services', title: 'Services and requests', detail: 'What is slow, what fails, and what calls what.', icon: Waypoints },
  { value: 'logs', title: 'Logs', detail: 'Search them, live or later, each beside its trace.', icon: ScrollText },
  { value: 'infrastructure', title: 'Kubernetes and hosts', detail: 'Nodes, pods and machines, and what restarts.', icon: Ship },
  { value: 'product', title: 'Product analytics', detail: 'Events, funnels and who comes back.', icon: CursorClick },
]

const FROM: { value: ComingFrom; label: string }[] = [
  { value: 'none', label: 'Nothing yet' },
  { value: 'datadog', label: 'Datadog' },
  { value: 'new-relic', label: 'New Relic' },
  { value: 'grafana', label: 'Grafana and Prometheus' },
  { value: 'elastic', label: 'Elastic' },
  { value: 'signoz', label: 'SigNoz' },
  { value: 'cloudwatch', label: 'CloudWatch' },
  { value: 'honeycomb', label: 'Honeycomb' },
  { value: 'other', label: 'Something else' },
]

// What moving over looks like from each, in a line: OpenTelemetry is the way in from all of them.
const MOVING: Partial<Record<ComingFrom, string>> = {
  datadog: 'You keep your code: point OpenTelemetry SDKs, or the Datadog Agent\u2019s OTLP output, at Opklar.',
  'new-relic': 'New Relic agents speak OTLP too: change the endpoint and the key, or move one service at a time.',
  grafana: 'Send what your OpenTelemetry Collector already gathers here as well, and compare the two.',
  elastic: 'Send logs with Fluent Bit or the Collector instead of Beats, and traces with OpenTelemetry SDKs.',
  signoz: 'Your OpenTelemetry instrumentation works as it is: change the endpoint and add the ingest key.',
  cloudwatch: 'Run the OpenTelemetry Collector beside your workloads and send to Opklar over OTLP.',
  honeycomb: 'Your OpenTelemetry exporters work as they are: change the endpoint and the key header.',
}

// Taken once, when the journey opens after sign-up: a reload must not show them again.
let freshKeys: FreshKey[] | null = null

/** The first minutes with Opklar, in the window's own frame: the grey sheet has the steps, where the pages will be. */
export function WelcomePage() {
  freshKeys ??= takeFreshKeys()
  const navigate = useNavigate()
  const project = useCurrentProject()
  const prefs = usePreferences()
  const save = useSavePreferences()
  const [step, setStep] = useState(0)
  const finish = async (to = '/overview') => {
    await save({ onboarded: true }).catch(() => {})
    navigate({ to })
  }

  return (
    <div className="flex h-(--screen) overflow-hidden max-lg:flex-col">
      <aside className="w-64 shrink-0 p-2 pr-0 max-lg:hidden">
        <div className="flex size-full flex-col rounded-xl bg-side p-2 shadow-hairline">
          <div className="flex h-9 shrink-0 items-center gap-2.5 px-2"><Logo /><span className="font-heading text-lg font-semibold tracking-[-0.03em]">Opklar</span></div>
          <ol className="mt-5 grid gap-1" aria-label="Setup steps">
            {STEPS.map((s, i) => (
              <li key={s.label}>
                <button type="button" onClick={() => setStep(i)} disabled={i >= step} aria-current={i === step ? 'step' : undefined} className={cn('grid w-full grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2.5 rounded-lg px-2.5 py-2 text-left text-sm', i < step && 'hover:bg-foreground/5', i === step && 'bg-raised shadow-chosen')}>
                  <span className="num grid h-[1.125rem] place-items-center text-muted-foreground">{i < step ? <Check className="text-foreground" /> : i + 1}</span>
                  <span className={cn(i === step ? 'font-semibold' : 'font-medium', i > step && 'text-muted-foreground')}>{s.label}</span>
                  <span className="col-start-2 text-muted-foreground">{s.detail}</span>
                </button>
              </li>
            ))}
          </ol>
          <p className="mt-auto px-2.5 pb-3 text-sm text-pretty text-muted-foreground">What you send stays on this server, in a database of your own.</p>
          {step < 3 && (
            <div className="border-t border-foreground/10 pt-2">
              <button type="button" onClick={() => finish()} className="flex h-9 w-full items-center rounded-lg px-2.5 text-sm font-medium hover:bg-foreground/5">Skip setup</button>
            </div>
          )}
        </div>
      </aside>
      <div className="flex items-center gap-2.5 px-(--page-x) pt-4 lg:hidden">
        <Logo />
        <span className="num text-sm text-muted-foreground">Step {step + 1} of {STEPS.length}</span>
        {step < 3 && <Button variant="ghost" size="sm" className="-mr-3 ml-auto" onClick={() => finish()}>Skip</Button>}
      </div>
      {step === 0 && <ProjectStep project={project} prefs={prefs} save={save} onNext={() => setStep(1)} />}
      {step === 1 && <ConnectStep projectId={project?.id} watch={prefs.watch ?? []} from={prefs.coming_from} keys={freshKeys} onBack={() => setStep(0)} onNext={() => setStep(2)} />}
      {step === 2 && <TeamStep projectId={project?.id} onBack={() => setStep(1)} onNext={() => setStep(3)} />}
      {step === 3 && <ReadyStep onDone={finish} />}
    </div>
  )
}

/** One step: what it is about, what it asks, and the way on, which never scrolls out of sight. */
function Stage({ title, lead, wide = false, children, onBack, onNext, next = 'Continue', busy, disabled }: { title: string; lead: string; wide?: boolean; children: ReactNode; onBack?: () => void; onNext: () => void; next?: string; busy?: boolean; disabled?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  // The step before is gone, and with it the button just pressed: the keyboard and the screen reader go on from here.
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        <div className={cn('mx-auto grid w-full grid-cols-[minmax(0,1fr)] gap-10 px-(--page-x) pt-7 pb-16 lg:pt-14', wide ? 'max-w-[74rem]' : 'max-w-[50rem]')}>
          <header>
            <h1 ref={heading} tabIndex={-1} className="font-heading text-3xl font-semibold tracking-[-0.035em] outline-none">{title}</h1>
            <p className="mt-2 max-w-[62ch] text-lg text-balance text-muted-foreground">{lead}</p>
          </header>
          {children}
        </div>
      </div>
      <footer className="flex shrink-0 items-center justify-end gap-2 border-t px-(--page-x) py-3.5">
        {onBack && <Button variant="ghost" onClick={onBack}>Back</Button>}
        <Button onClick={onNext} disabled={busy || disabled}>{busy ? 'Saving…' : next}</Button>
      </footer>
    </main>
  )
}

const PICK = 'inline-flex items-center rounded-full border border-input text-sm font-medium transition-colors hover:border-faint aria-checked:border-primary aria-checked:shadow-[inset_0_0_0_1px_var(--primary)]'

// ---------- 1: the project, and what matters ----------

function ProjectStep({ project, prefs, save, onNext }: { project: ReturnType<typeof useCurrentProject>; prefs: ReturnType<typeof usePreferences>; save: ReturnType<typeof useSavePreferences>; onNext: () => void }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(project?.name ?? '')
  const [watch, setWatch] = useState<Watch[]>(prefs.watch ?? ['services', 'logs'])
  const [from, setFrom] = useState<ComingFrom | undefined>(prefs.coming_from)
  const [busy, setBusy] = useState(false)
  const canRename = !!project && project.kind !== 'self' && project.scopes?.includes('project:manage') !== false
  const next = async () => {
    setBusy(true)
    try {
      if (project && canRename && name.trim() && name.trim() !== project.name) {
        await api(`/v1/projects/${project.id}`, {}, { method: 'PUT', body: { name: name.trim() } })
        await queryClient.invalidateQueries({ queryKey: ['account'] })
      }
      await save({ watch, ...(from && { coming_from: from }) })
      onNext()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Stage title="Welcome to Opklar" lead="Three questions, so that the next steps fit what you run. You can change it all later." onNext={next} busy={busy} disabled={watch.length === 0}>
      {canRename && (
        <Field label="Name this project" hint="One project for each product or environment: its data, its keys and its team are its own." className="max-w-md">
          <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Name this project" placeholder="Checkout, production" maxLength={80} />
        </Field>
      )}
      <fieldset>
        <legend className="mb-3 text-lg font-semibold tracking-[-0.012em]">What do you want to see?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {WATCH.map((w) => (
            <label key={w.value} className="flex cursor-pointer items-start gap-3 rounded-xl bg-panel p-4 transition-colors hover:bg-fill">
              <w.icon className="mt-px size-[18px]" />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="font-semibold">{w.title}</span>
                <span className="text-sm text-pretty text-muted-foreground">{w.detail}</span>
              </span>
              <Checkbox checked={watch.includes(w.value)} onCheckedChange={(on) => setWatch(on ? [...watch, w.value] : watch.filter((x) => x !== w.value))} aria-label={w.title} />
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <h2 id="from" className="mb-3 text-lg font-semibold tracking-[-0.012em]">What do you use today?</h2>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="from">
          {FROM.map((f) => {
            const logo = logoOf(`from-${f.value}`)
            return (
              <button key={f.value} type="button" role="radio" aria-checked={from === f.value} onClick={() => setFrom(f.value)} className={cn(PICK, 'h-9 gap-2 pr-3.5', logo ? 'pl-1.5' : 'pl-3.5')}>
                {logo && <Tile className="size-6 rounded-full"><img src={logo} alt="" className="size-4 object-contain" /></Tile>}
                {f.label}
              </button>
            )
          })}
        </div>
        {from && MOVING[from] && <p className="mt-3 text-pretty text-muted-foreground">{MOVING[from]}</p>}
      </div>
    </Stage>
  )
}

// ---------- 2: a source, its guide, and the first data arriving ----------

function ConnectStep({ projectId, watch, from, keys, onBack, onNext }: { projectId?: string; watch: Watch[]; from?: ComingFrom; keys: FreshKey[] | null; onBack: () => void; onNext: () => void }) {
  const config = useQuery({ queryKey: ['auth-config'], queryFn: () => api<Config>('/v1/auth/config') })
  const [key, setKey] = useState<string | undefined>(keys?.find((k) => k.scope === 'ingest')?.key)
  const [query, setQuery] = useState('')
  // Sources that fit the answers come first.
  const groups = useMemo(() => {
    const fit = new Set<string>()
    if (watch.includes('services')) for (const id of ['node', 'python', 'java', 'go', 'browser']) fit.add(id)
    if (watch.includes('logs')) fit.add('files')
    if (watch.includes('infrastructure')) for (const id of ['kubernetes', 'host']) fit.add(id)
    if (watch.includes('product')) fit.add('events')
    return [{ label: 'Fits what you picked', sources: SOURCES.filter((s) => fit.has(s.id)) }, ...CATEGORIES.map((c) => ({ label: c, sources: SOURCES.filter((s) => s.category === c && !fit.has(s.id)) }))]
  }, [watch])
  const [picked, setPicked] = useState<Source>(() => groups[0]!.sources[0] ?? SOURCES[0]!)
  const words = query.trim().toLowerCase()
  const shown = groups.map((g) => ({ ...g, sources: g.sources.filter((s) => `${s.label} ${s.blurb}`.toLowerCase().includes(words)) })).filter((g) => g.sources.length)

  const [creating, setCreating] = useState(false)
  const createKey = async () => {
    if (!projectId) return
    setCreating(true)
    try {
      const fresh = await api<FreshKey>(`/v1/projects/${projectId}/keys`, {}, { method: 'POST', body: { name: 'Setup guide', scope: 'ingest' } })
      setKey(fresh.key)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setCreating(false)
    }
  }
  const target = { url: config.data?.ingest_url ?? `${location.protocol}//${location.hostname}:8080`, grpc: config.data?.grpc_url ?? '', key: key ?? '<your ingest key>', consoleUrl: `${location.origin}/console` }

  return (
    <Stage wide title="Connect your first source" lead={`Pick what you run and follow its steps. ${(from && MOVING[from]) ?? 'The address and the key are already filled in.'}`} onBack={onBack} onNext={onNext}>
      <Group>
        <GroupRow label="Ingest key" hint={key ? 'Shown this once, and only its hash is stored. The steps below have it; keep a copy somewhere safe.' : 'The steps need one. A key is shown only when it is made, so make one for this guide.'}>
          {key ? (
            <>
              <code className="font-mono text-sm break-all select-all" data-secret>{key}</code>
              <CopyButton value={key} label="Ingest key" />
            </>
          ) : (
            <Button variant="outline" onClick={createKey} disabled={creating || !projectId}>{creating ? 'Making it…' : 'Make a key'}</Button>
          )}
        </GroupRow>
        <Arrival />
      </Group>
      <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="flex max-h-80 flex-col rounded-xl bg-side p-2 shadow-hairline lg:sticky lg:top-4 lg:max-h-[max(20rem,calc(var(--screen)-27.5rem))]">
          <SearchField value={query} onChange={setQuery} placeholder="Search sources" className="w-full shrink-0" />
          <div className="scrollbar-thin -mx-2 mt-2.5 grid min-h-0 gap-2.5 overflow-y-auto px-2 pt-px pb-1">
            {shown.map((g) => (
              <section key={g.label} aria-label={g.label} className="grid">
                <h2 className="flex h-[22px] items-center px-2 text-xs font-medium text-muted-foreground">{g.label}</h2>
                {g.sources.map((s) => (
                  <button key={s.id} type="button" aria-pressed={picked.id === s.id} onClick={() => setPicked(s)} className={cn('flex h-8 items-center gap-2.5 rounded-lg px-2 text-left text-sm hover:bg-foreground/5', picked.id === s.id && 'bg-raised font-medium shadow-chosen hover:bg-raised')}>
                    <Mark source={s} />
                    <span className="truncate">{s.label}</span>
                  </button>
                ))}
              </section>
            ))}
            {shown.length === 0 && <p className="px-2 py-1 text-sm text-pretty text-muted-foreground">No guide by that name yet. Any OpenTelemetry SDK works with the variables of the Node.js steps.</p>}
          </div>
        </div>
        <Guide key={picked.id} source={picked} target={target} />
      </div>
    </Stage>
  )
}

/** A brand's logo stands on white, so that dark ones (Rust, Linux, curl) are seen after dark too. */
const Tile = ({ className, children }: { className: string; children: ReactNode }) => (
  <span className={cn('grid shrink-0 place-items-center bg-white text-[#0c0e12] shadow-[inset_0_0_0_0.5px_rgb(12_14_18/0.14)]', className)} aria-hidden>{children}</span>
)

const OURS: Record<string, Icon> = { files: ScrollText, events: CursorClick, vitals: Timer, replay: MonitorPlay }
function Mark({ source, large = false }: { source: Source; large?: boolean }) {
  const logo = logoOf(source.id), Glyph = OURS[source.id]
  return (
    <Tile className={large ? 'size-11 rounded-lg text-base font-semibold' : 'size-5 rounded-sm text-[0.625rem] font-semibold'}>
      {logo ? <img src={logo} alt="" className="size-[68%] object-contain" /> : Glyph ? <Glyph className="size-[60%]" /> : source.mark}
    </Tile>
  )
}

function Guide({ source, target }: { source: Source; target: Parameters<Source['steps']>[0] }) {
  return (
    <article className="min-w-0" aria-labelledby="guide">
      <header className="flex items-center gap-3.5">
        <Mark source={source} large />
        <div className="min-w-0">
          <h2 id="guide" className="text-xl font-semibold tracking-[-0.018em]">{source.label}</h2>
          <p className="text-pretty text-muted-foreground">{source.blurb}</p>
        </div>
      </header>
      <ol className="mt-7 grid gap-8">
        {source.steps(target).map((s, i) => (
          <li key={s.title} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3">
            <span className="num grid size-6 place-items-center rounded-full bg-fill text-xs font-semibold">{i + 1}</span>
            <div className="grid min-w-0 gap-2.5">
              <div>
                <h3 className="text-lg leading-6 font-semibold tracking-[-0.012em]">{s.title}</h3>
                {s.note && <p className="mt-0.5 max-w-[68ch] text-pretty text-muted-foreground">{s.note}</p>}
              </div>
              {s.code && <CodeBlock code={s.code} />}
              {s.choices && <Choices choices={s.choices} />}
            </div>
          </li>
        ))}
      </ol>
    </article>
  )
}

/** One step, for each framework: their names, and the files for the one picked. */
function Choices({ choices }: { choices: NonNullable<Step['choices']> }) {
  const [id, setId] = useState(choices[0]!.id)
  const picked = choices.find((c) => c.id === id)!
  return (
    <div className="grid min-w-0 gap-4">
      <div role="radiogroup" aria-label="Framework" className="flex flex-wrap gap-1.5">
        {choices.map((c) => <button key={c.id} type="button" role="radio" aria-checked={c.id === id} onClick={() => setId(c.id)} className={cn(PICK, 'h-8 px-3')}>{c.label}</button>)}
      </div>
      <p className="max-w-[68ch] text-pretty text-muted-foreground">{picked.note}</p>
      {picked.files.map((f) => (
        <div key={f.file} className="grid min-w-0 gap-1.5">
          <code className="font-mono text-sm text-muted-foreground">{f.file}</code>
          <CodeBlock code={f.code} />
        </div>
      ))}
    </div>
  )
}

/** Watches for the first data: how much of each kind came today, and who sent it. */
function Arrival() {
  const usage = useQuery({ queryKey: ['welcome-usage'], queryFn: () => api<Usage>('/v1/usage', { days: 1 }), refetchInterval: 3000 })
  const today = usage.data?.days.at(-1), senders = usage.data?.services
  const kinds = [['Traces', today?.spans], ['Logs', today?.logs], ['Metrics', today?.metric_points], ['Product events', today?.events]] as const
  const any = kinds.some(([, n]) => n)
  const names = [...new Set([...(senders?.spans ?? []), ...(senders?.logs ?? [])].map((s) => s.service))]
  return (
    <div role="status" aria-live="polite">
      <GroupRow
        label={any ? <State tone="green">Data is arriving</State> : <span className="flex items-center gap-2"><Lamp tone="grey" className="animate-pulse" />Waiting for your first data</span>}
        hint={any ? names.length > 0 && `From ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}.` : 'It shows here within seconds of being sent.'}
      >
        <dl className="flex flex-wrap gap-x-7 gap-y-1">
          {kinds.map(([label, n]) => (
            <div key={label}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className={cn('num font-semibold', !n && 'font-normal text-muted-foreground')}>{n ? compact(n) : 'none yet'}</dd>
            </div>
          ))}
        </dl>
      </GroupRow>
    </div>
  )
}

// ---------- 3: the team ----------

const ROLES = [
  { value: 'viewer', label: 'Viewer', may: 'Reads everything in the project: traces, logs, dashboards, alerts. Changes nothing.' },
  { value: 'editor', label: 'Editor', may: 'Also builds dashboards, alerts, SLOs and views, sorts exceptions and uploads source maps.' },
  { value: 'admin', label: 'Admin', may: 'Also manages API keys, members, roles and the audit log.' },
] as const

function TeamStep({ projectId, onBack, onNext }: { projectId?: string; onBack: () => void; onNext: () => void }) {
  const me = useAccount().data?.user
  const [rows, setRows] = useState([{ email: '', role: 'editor' }])
  const [busy, setBusy] = useState(false)
  const filled = rows.filter((r) => r.email.trim())
  const set = (i: number, change: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...change } : r)))
  const send = async () => {
    if (!projectId || filled.length === 0) return onNext()
    setBusy(true)
    const results = await Promise.allSettled(filled.map((r) => api(`/v1/projects/${projectId}/invites`, {}, { method: 'POST', body: { email: r.email.trim(), role: r.role } })))
    setBusy(false)
    const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [{ row: filled[i]!, why: (r.reason as Error).message }] : []))
    // Only those that did not go out stay in the form: sending again must not invite the others twice.
    if (failed.length) return setRows(failed.map((f) => f.row)), toast.error(failed.map((f) => `${f.row.email}: ${f.why}`).join('\n'))
    toast.success(filled.length === 1 ? 'Invitation sent' : `${filled.length} invitations sent`)
    onNext()
  }
  return (
    <Stage title="Bring your team" lead="Everyone gets a link of their own, good for one use, with the role you choose." onBack={onBack} onNext={send} busy={busy} next={filled.length ? `Send ${filled.length === 1 ? 'invitation' : `${filled.length} invitations`}` : 'Not now'}>
      <div className="grid gap-2">
        {me?.verified === false && <p className="mb-3 flex items-baseline gap-2.5 text-pretty text-muted-foreground"><Lamp tone="amber" className="translate-y-px" />Open the link we sent to {me.email} first. Invitations can go out once your own address is confirmed.</p>}
        <div className="grid grid-cols-[minmax(0,1fr)_6.5rem_2.25rem] sm:grid-cols-[minmax(0,1fr)_7.5rem_2.25rem] gap-2 text-sm font-medium"><span>Email address</span><span>Role</span></div>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_6.5rem_2.25rem] sm:grid-cols-[minmax(0,1fr)_7.5rem_2.25rem] gap-2">
            <Input type="email" value={r.email} onChange={(e) => set(i, { email: e.target.value })} placeholder="name@company.com" aria-label={`Email address ${i + 1}`} />
            <Select value={r.role} onValueChange={(role) => set(i, { role })}>
              <SelectTrigger className="w-full" aria-label={`Role ${i + 1}`}><SelectValue /></SelectTrigger>
              <SelectContent>{ROLES.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
            <Button variant="ghost" size="icon" className="text-muted-foreground" aria-label={`Remove row ${i + 1}`} disabled={rows.length === 1 && !r.email} onClick={() => setRows(rows.length > 1 ? rows.filter((_, j) => j !== i) : [{ email: '', role: 'editor' }])}><Trash2 /></Button>
          </div>
        ))}
        <Button variant="outline" size="sm" className="mt-1 w-fit" onClick={() => setRows([...rows, { email: '', role: 'editor' }])}><Plus />Add another</Button>
      </div>
      <Group title="What each role may do" note="You can make roles of your own later, in the settings.">
        {ROLES.map((r) => <GroupRow key={r.value} label={r.label} hint={r.may} />)}
      </Group>
    </Stage>
  )
}

// ---------- 4: ready ----------

const NEXT: { to: string; title: string; text: string; icon: Icon }[] = [
  { to: '/overview', title: 'Overview', text: 'What needs a look now, and how every service is doing.', icon: LayoutGrid },
  { to: '/dashboards', title: 'Dashboards', text: 'Start from a template, or build your own from traces, logs and metrics.', icon: Gauge },
  { to: '/alerts', title: 'Alerts', text: 'Hear about it when errors, response times or a log line cross a limit.', icon: BellRing },
]

function ReadyStep({ onDone }: { onDone: (to?: string) => void }) {
  return (
    <Stage title="You are set" lead="A short list on the overview holds what is left to do, and ticks itself off. Or start with one of these." onNext={() => onDone()} next="Open the console">
      <ul className="-mx-3 grid">
        {NEXT.map((n) => (
          <li key={n.to}>
            <button type="button" onClick={() => onDone(n.to)} className="group flex w-full items-center gap-4 rounded-xl px-3 py-3.5 text-left hover:bg-row-hover">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-fill"><n.icon className="size-[18px]" /></span>
              <span className="grid min-w-0 flex-1"><span className="font-semibold">{n.title}</span><span className="text-pretty text-muted-foreground">{n.text}</span></span>
              <ArrowRight className="text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </button>
          </li>
        ))}
      </ul>
    </Stage>
  )
}
