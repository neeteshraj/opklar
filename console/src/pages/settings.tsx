import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearch } from '@tanstack/react-router'
import { type FormEvent, Fragment, type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { AuditLog, SecuritySettings } from '@/components/audit'
import { Avatar } from '@/components/avatar'
import { confirmed } from '@/components/confirm'
import { ChevronRight, FolderKanban, KeyRound, Plus, ShieldCheck, Trash2, Users } from '@/components/icons'
import { CopyButton, DataTable, Empty, ErrorBox, Field, Group, GroupRow, Once, Panel, Segmented, Stat, StatStrip, State } from '@/components/kit'
import { ProvisioningSettings } from '@/components/provisioning'
import { RetentionSettings } from '@/components/retention'
import { SecretsSettings } from '@/components/secrets'
import { Account, Projects } from '@/components/settings-account'
import { CHANGES, Column, Name, ONE_LINE, SaveBar, Section } from '@/components/settings-section'
import { Members, Roles, useMembers, useRoles } from '@/components/settings-team'
import { CodeBlock, Endpoint, Secret } from '@/components/setup'
import { SetupFile } from '@/components/setup-file'
import { SetupHistory } from '@/components/setup-history'
import type { SettingsSection } from '@/components/sidebar'
import { SourceMaps } from '@/components/source-maps'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { WeeklyReportSettings } from '@/components/weekly-report'
import { api, useApi } from '@/lib/api'
import { formatTime } from '@/lib/display'
import { ago, compact } from '@/lib/format'
import { type FreshKey, type Project, takeFreshKeys, useAccount, useCan, useCurrentProject } from '@/lib/session'

type KeyInfo = Omit<FreshKey, 'key'> & { created_by: string }
type Usage = { days: { spans: number; logs: number; metric_points: number; events: number }[]; services: { spans: { service: string }[]; logs: { service: string }[] } }

// Taken once, when the module first renders after sign-up: a reload must not show them again.
let welcomeKeys: FreshKey[] | null = null

export function SettingsPage() {
  const search = useSearch({ from: '/settings' })
  welcomeKeys ??= search.welcome ? takeFreshKeys() : []
  const account = useAccount().data
  const project = useCurrentProject()
  const alerts = useCan('alerts:write')
  const dashboards = useCan('dashboards:write')
  const slos = useCan('slos:write')
  const section = search.section ?? (welcomeKeys.length ? 'connect' : 'overview')

  const pages: Partial<Record<SettingsSection, ReactNode>> = {
    audit: <Audit />,
    retention: <RetentionSettings />,
    security: <SecuritySettings />,
    provisioning: <ProvisioningSettings />,
    account: account && <Account user={account.user} />,
    projects: <Projects projects={account?.projects ?? []} />,
    ...(project && {
      overview: <Overview project={project} />,
      connect: <Connect fresh={welcomeKeys} self={project.kind === 'self'} />,
      keys: <Keys project={project} />,
      members: project.kind === 'self' ? <NoTeam id="members" /> : <Members project={project} />,
      roles: project.kind === 'self' ? <NoTeam id="roles" /> : <Roles project={project} />,
      sourcemaps: <Maps />,
      secrets: <SecretsSettings editable={alerts} />,
      report: <WeeklyReportSettings editable={alerts} />,
      setup: <SetupFile editable={alerts && dashboards && slos} />,
      history: <SetupHistory editable={alerts} />,
    }),
  }
  // Another project is another page: nothing half typed goes over into it.
  return (
    <Fragment key={project?.id}>
      {pages[section] ?? (
        <Section id={section} lead="This is about one project, and you are in none.">
          <Empty icon={<FolderKanban />} title="You are in no project">Make one under <Link to="/settings" search={{ section: 'projects' }} className="text-primary">Your projects</Link>, or ask a colleague to invite you to theirs.</Empty>
        </Section>
      )}
    </Fragment>
  )
}

/** Members and roles of the project that holds Opklar's own telemetry: there are none to change. */
const NoTeam = ({ id }: { id: 'members' | 'roles' }) => (
  <Section id={id} lead="This project holds Opklar’s own telemetry.">
    <Empty icon={<Users />} title="This project has no team of its own">Who runs the server sees it. Your other projects have members and roles.</Empty>
  </Section>
)

/** The trail of this project; whoever owns the server also sees sign-ins and changes to the server. */
function Audit() {
  const security = useApi<{ can_edit: boolean }>('/v1/server/security')
  const owner = security.data?.can_edit ?? false
  const allowed = useCan('audit:read')
  if (allowed || owner) return <AuditLog owner={owner} project={allowed} />
  return (
    <Section id="audit" lead="Who changed what, who signed in, and what was refused.">
      <Once of={[security]}><Empty icon={<ShieldCheck />} title="Your role does not include this">Admins read the audit log, and can let other roles do so under Roles and access.</Empty></Once>
    </Section>
  )
}

function Maps() {
  // The same answer the list below reads.
  const maps = useApi<{ releases: unknown[] }>('/v1/sourcemaps').data?.releases.length
  return <Section id="sourcemaps" state={maps ? `${maps} ${maps === 1 ? 'release' : 'releases'}` : undefined} lead="They let an error from a minified build read like the code you wrote."><SourceMaps /></Section>
}

const useUsage = () => useApi<Usage>('/v1/usage', { days: 1 })
const useKeys = (project: Project) => useApi<{ keys: KeyInfo[] }>(`/v1/projects/${project.id}/keys`)

/** The project itself: what it got today, what it is called, and the people and keys in it. */
function Overview({ project }: { project: Project }) {
  const self = project.kind === 'self'
  const mayRename = useCan('project:manage') && !self
  const queryClient = useQueryClient()
  const usage = useUsage()
  const members = useMembers(project, !self)
  const keys = useKeys(project)
  const role = useRoles(project).data?.roles.find((r) => r.id === project.role)
  const [draft, setDraft] = useState<string>()
  const name = draft ?? project.name
  const today = usage.data?.days.at(-1)
  const arrived = today && today.spans + today.logs + today.metric_points + today.events > 0
  const people = members.data?.members ?? []
  const keyNames = keys.data?.keys.map((k) => k.name) ?? []
  return (
    <Section
      id="overview"
      title={project.name}
      state={usage.data && <State tone={arrived ? 'green' : 'grey'}>{arrived ? 'Data arrives' : 'Nothing arrived today'}</State>}
      lead={self ? 'How this server itself is doing: Opklar’s own telemetry.' : 'What arrived today, and what belongs to this project.'}
    >
      <Column>
        {usage.error ? <ErrorBox error={usage.error} /> : (
          <StatStrip loading={!usage.data}>
            <Stat label="Spans today" value={compact(today?.spans ?? 0)} />
            <Stat label="Log lines today" value={compact(today?.logs ?? 0)} />
            <Stat label="Metric points today" value={compact(today?.metric_points ?? 0)} />
            <Stat label="Events today" value={compact(today?.events ?? 0)} />
          </StatStrip>
        )}
        <Group>
          <GroupRow label="Name">{mayRename ? <Input form={CHANGES} value={name} onChange={(e) => setDraft(e.target.value)} maxLength={100} aria-label="Name" className="w-64" /> : project.name}</GroupRow>
          <GroupRow label="Project id">
            <span className="flex min-w-0 items-center gap-1">
              <code className="min-w-0 font-mono text-sm break-all">{project.id}</code>
              <CopyButton value={project.id} label="project id" className="-mr-2" />
            </span>
          </GroupRow>
          <GroupRow label="Made" className={ONE_LINE}>{formatTime(new Date(project.created_at), { dateStyle: 'long' })}</GroupRow>
        </Group>
        <Group>
          <LinkRow section="connect" label="Connect data" hint="The addresses, and what to paste in each language" />
          <LinkRow section="keys" label="API keys" hint={!keys.data ? undefined : keyNames.length ? `${keyNames.slice(0, 2).join(', ')}${keyNames.length > 2 ? `, and ${keyNames.length - 2} more` : ''}` : self ? 'None needed' : 'None yet'}>{keyNames.length || ''}</LinkRow>
          {!self && (
            <LinkRow section="members" label="Members" hint={people.map((m) => m.name).slice(0, 3).join(', ') + (people.length > 3 ? `, and ${people.length - 3} more` : '')}>
              <span className="flex -space-x-1.5">{people.slice(0, 5).map((m) => <Avatar key={m.id} user={m} className="size-6 text-xs ring-2 ring-panel" />)}</span>
            </LinkRow>
          )}
          {!self && role && <LinkRow section="roles" label="Your role" hint={role.description}>{role.name}</LinkRow>}
        </Group>
        <SaveBar
          changed={name.trim() !== project.name}
          ready={!!name.trim()}
          onUndo={() => setDraft(undefined)}
          onSave={async () => {
            await api(`/v1/projects/${project.id}`, {}, { method: 'PUT', body: { name: name.trim() } })
            await queryClient.invalidateQueries({ queryKey: ['account'] })
            setDraft(undefined)
          }}
        />
      </Column>
    </Section>
  )
}

/** A row that leads to another page of the settings; all of it can be pressed. */
const LinkRow = ({ section, label, hint, children }: { section: SettingsSection; label: string; hint?: string; children?: ReactNode }) => (
  <Link to="/settings" search={{ section }} className="group relative isolate block">
    <span className="absolute inset-x-[-12px] inset-y-1 -z-10 rounded-lg group-hover:bg-fill" />
    <GroupRow label={label} hint={hint} className={ONE_LINE}>{children}<ChevronRight className="text-muted-foreground" /></GroupRow>
  </Link>
)

// Every OpenTelemetry SDK reads the same variables, so one block works for any language; the others add what starts it.
const languages = (url: string, key: string) => {
  const vars = [`OTEL_EXPORTER_OTLP_ENDPOINT=${url}`, 'OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf', `OTEL_EXPORTER_OTLP_HEADERS=x-api-key=${key}`, 'OTEL_SERVICE_NAME=my-service']
  const exports = vars.map((v) => `export ${v}`).join('\n')
  return [
    { id: 'env', label: 'Any language', note: 'Set these where your service runs. Every OpenTelemetry SDK reads them.', code: vars.join('\n') },
    {
      id: 'node',
      label: 'Node.js',
      note: 'Follows HTTP, databases and more by itself, without a change to your code.',
      code: `npm install @opentelemetry/auto-instrumentations-node
${exports}
node --require @opentelemetry/auto-instrumentations-node/register app.js`,
    },
    {
      id: 'python',
      label: 'Python',
      note: 'opentelemetry-instrument starts your app and follows the popular libraries, without a change to your code.',
      code: `pip install opentelemetry-distro opentelemetry-exporter-otlp
opentelemetry-bootstrap -a install
${exports}
opentelemetry-instrument python app.py`,
    },
    {
      id: 'go',
      label: 'Go',
      note: 'The exporter otlptracehttp reads the same variables.',
      code: `go get go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp
${exports}
# exporter, _ := otlptracehttp.New(ctx) // picks up the endpoint and headers above`,
    },
    {
      id: 'java',
      label: 'Java',
      note: 'The Java agent follows the JVM from the moment it starts.',
      code: `curl -sLO https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar
${exports}
java -javaagent:opentelemetry-javaagent.jar -jar app.jar`,
    },
    {
      id: 'dotnet',
      label: '.NET',
      note: 'Follows a .NET app by itself, without a change to your code.',
      code: `curl -sSfL https://github.com/open-telemetry/opentelemetry-dotnet-instrumentation/releases/latest/download/otel-dotnet-auto-install.sh | sh
${exports}
. $HOME/.otel-dotnet-auto/instrument.sh && dotnet run`,
    },
    {
      id: 'curl',
      label: 'curl',
      note: 'Sends one log line by hand, to see it arrive under Logs.',
      code: `curl -X POST ${url}/v1/logs \\
  -H 'content-type: application/json' -H 'x-api-key: ${key}' \\
  -d '{"resourceLogs":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"hello"}}]},"scopeLogs":[{"logRecords":[{"severityNumber":9,"body":{"stringValue":"hello from curl"}}]}]}]}'`,
    },
  ]
}

/** Where services send their telemetry, and what to paste for it. */
function Connect({ fresh, self }: { fresh: FreshKey[]; self: boolean }) {
  const config = useQuery({ queryKey: ['auth-config'], queryFn: () => api<{ ingest_url: string; grpc_url: string }>('/v1/auth/config') })
  const usage = useUsage().data
  const maker = useCan('keys:manage')
  const services = usage && new Set([...usage.services.spans, ...usage.services.logs].map((s) => s.service)).size
  const key = fresh.find((k) => k.scope === 'ingest')?.key
  const url = config.data?.ingest_url ?? ''
  return (
    <Section
      id="connect"
      state={services !== undefined && <State tone={services ? 'green' : 'grey'}>{services ? `${services} ${services === 1 ? 'service sends' : 'services send'} data` : 'Nothing arrives yet'}</State>}
      lead="Where your services send their telemetry. Anything that speaks OpenTelemetry can send here."
    >
      <Column>
        {fresh.length > 0 && (
          <Panel title="Your project is ready" bodyClassName="grid gap-2">
            <p className="pb-1 text-pretty text-muted-foreground">Copy these keys now and keep them safe. They are shown this once: only a hash of each is stored. You can make new ones at any time.</p>
            {fresh.map((k) => <Secret key={k.id} label={k.scope === 'ingest' ? 'Ingest key, only sends data' : 'Query key, reads the data and changes the setup'} value={k.key} />)}
          </Panel>
        )}
        <Once of={[config]} rows={6}>
          <Panel title="Addresses" bodyClassName="grid gap-3 sm:grid-cols-2">
            <Endpoint label="Over HTTP: traces, logs, metrics" value={url} />
            <Endpoint label="Over gRPC" value={config.data?.grpc_url ?? ''} />
          </Panel>
          <Panel title="What to paste">
            <Tabs defaultValue="env" className="gap-3">
              <TabsList aria-label="Language">{languages(url, '').map((l) => <TabsTrigger key={l.id} value={l.id}>{l.label}</TabsTrigger>)}</TabsList>
              {languages(url, key ?? '<your ingest key>').map((l) => (
                <TabsContent key={l.id} value={l.id} className="grid gap-3">
                  <p className="text-pretty text-muted-foreground">{l.note}</p>
                  <CodeBlock code={l.code} />
                </TabsContent>
              ))}
            </Tabs>
            {!key && (
              <p className="pt-3 text-pretty text-muted-foreground">
                {self ? 'Opklar sends its own telemetry to this project by itself. For your services, change to one of your own projects and make a key there.'
                  : maker ? <>Put an ingest key of this project where it says so. You make one under <Link to="/settings" search={{ section: 'keys' }} className="text-primary">API keys</Link>, where it is shown once.</>
                  : 'Put an ingest key of this project where it says so. Someone whose role includes API keys can make one for you.'}
              </p>
            )}
          </Panel>
        </Once>
        <Group>
          <GroupRow label="Kubernetes, hosts, log files and more" hint="A guide for each, which also watches until the first data arrives.">
            <Button asChild size="sm" variant="outline"><Link to="/welcome">Open the guides</Link></Button>
          </GroupRow>
        </Group>
      </Column>
    </Section>
  )
}

const CAN = {
  ingest: { label: 'Only send data', hint: 'It can do nothing else, so it may ship inside an app.' },
  query: { label: 'Read the data, change the setup', hint: 'For scripts, CI and screens on a wall. Keep it private, and never put it inside an app.' },
}

/** The keys that programs use in place of a person's sign-in. */
function Keys({ project }: { project: Project }) {
  const self = project.kind === 'self'
  const admin = useCan('keys:manage') && !self
  const queryClient = useQueryClient()
  const path = `/v1/projects/${project.id}/keys`
  const answer = useKeys(project)
  const people = useMembers(project).data?.members
  const [adding, setAdding] = useState(false)
  const keys = answer.data?.keys ?? []
  const refresh = () => queryClient.invalidateQueries({ queryKey: [path] })
  const revoke = async (k: KeyInfo) => {
    if (!(await confirmed({ title: `Revoke ${k.name}?`, body: 'Whatever uses it is refused within 10 seconds. This cannot be undone.', action: 'Revoke' }))) return
    await api(`${path}/${k.id}`, {}, { method: 'DELETE' }).then(() => toast.success('Key revoked'), (e: Error) => toast.error(e.message))
    refresh()
  }
  return (
    <Section
      id="keys"
      state={keys.length > 0 && `${keys.length} ${keys.length === 1 ? 'key' : 'keys'}`}
      actions={admin && <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus /> New key</Button>}
      lead="What programs use in place of a sign-in: ingest keys to send data, query keys to read it."
    >
      <Once of={[answer]} rows={4}>
        <DataTable
          rows={keys}
          rowKey={(k) => k.id}
          empty={
            self ? <Empty icon={<KeyRound />} title="No keys, and none needed">Opklar sends its own telemetry here by itself.</Empty>
              : <Empty icon={<KeyRound />} title="No keys yet">{admin ? 'Make an ingest key to send data, or a query key for scripts that read it.' : 'Someone whose role includes API keys can make them.'}</Empty>
          }
          columns={[
            { key: 'name', header: 'Name', sort: (k) => k.name, cell: (k) => <Name>{k.name}</Name> },
            { key: 'scope', header: 'What it can do', sort: (k) => k.scope, cell: (k) => CAN[k.scope].label },
            { key: 'prefix', header: 'Begins with', cell: (k) => <code className="font-mono text-xs">{k.prefix}</code> },
            { key: 'by', header: 'Made by', cell: (k) => people && <Name className="max-w-[24ch]">{people.find((m) => m.id === k.created_by)?.name ?? 'someone who left'}</Name> },
            { key: 'created', header: 'Made', sort: (k) => k.created_at, cell: (k) => ago(k.created_at) },
            { key: 'go', header: '', align: 'right', cell: (k) => admin && <Button variant="ghost" size="icon-sm" className="-mr-2 text-muted-foreground" aria-label={`Revoke ${k.name}`} onClick={() => revoke(k)}><Trash2 /></Button> },
          ]}
        />
      </Once>
      {adding && <NewKey path={path} onMade={refresh} onClose={() => setAdding(false)} />}
    </Section>
  )
}

/** Asks for what a key is needed, then shows it: this once, for only its hash is stored. */
function NewKey({ path, onMade, onClose }: { path: string; onMade: () => void; onClose: () => void }) {
  const [name, setName] = useState('')
  const [scope, setScope] = useState<'ingest' | 'query'>('ingest')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<FreshKey | null>(null)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      setMade(await api<FreshKey>(path, {}, { method: 'POST', body: { name: name.trim(), scope } }))
      onMade()
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* A click beside it must not take the key away before it is copied. */}
      <DialogContent className="sm:max-w-lg" onInteractOutside={(e) => made && e.preventDefault()}>
        {made ? (
          <>
            <DialogHeader>
              <DialogTitle>Copy your new key</DialogTitle>
              <DialogDescription>It is not shown again: only its hash is stored. If you lose it, revoke it and make another.</DialogDescription>
            </DialogHeader>
            <Secret label={made.name} value={made.key} />
            <DialogFooter><Button onClick={onClose}>Done</Button></DialogFooter>
          </>
        ) : (
          <form onSubmit={submit} className="grid gap-5">
            <DialogHeader>
              <DialogTitle>Create an API key</DialogTitle>
            </DialogHeader>
            <Field label="Name" hint="Where it will be used, so that you know later what to revoke" error={error}>
              <Input autoFocus required maxLength={100} value={name} onChange={(e) => (setName(e.target.value), setError(''))} placeholder="Checkout, production" aria-label="Name" aria-invalid={!!error} />
            </Field>
            <Field label="What it can do" hint={CAN[scope].hint}>
              <Segmented label="What it can do" value={scope} onChange={setScope} options={[{ value: 'ingest', label: CAN.ingest.label }, { value: 'query', label: 'Read and change' }]} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
              <Button type="submit" disabled={!name.trim() || busy}>Create key</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
