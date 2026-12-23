import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Inbox, ArrowRight, FolderKanban, KeyRound, LayoutGrid, type LucideIcon, Plug, Plus, ShieldCheck, SlidersHorizontal, Trash2, UserRound, Users, Braces, Server, ScrollText } from '@/components/icons'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { CopyButton, DataTable, Empty, Panel, Segmented, Stat, StatStrip, Loading } from '@/components/kit'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PageBar } from '@/components/shell'
import { CodeBlock, Endpoint, Secret } from '@/components/setup'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'
import { ago, compact } from '@/lib/format'
import { cn } from '@/lib/utils'
import { SourceMaps } from '@/components/source-maps'
import { Avatar } from '@/components/avatar'
import { RetentionSettings } from '@/components/retention'
import { AuditLog, SecuritySettings } from '@/components/audit'
import { ProvisioningSettings } from '@/components/provisioning'
import { WeeklyReportSettings } from '@/components/weekly-report'
import { SecretsSettings } from '@/components/secrets'
import { SetupFile } from '@/components/setup-file'
import { SetupHistory } from '@/components/setup-history'
import { TwoFactor } from '@/components/two-factor'
import { formatTime } from '@/lib/display'
import { type FreshKey, type Role, type Scope, setProject, takeFreshKeys, useAccount, useCan, useCurrentProject } from '@/lib/session'

type KeyInfo = Omit<FreshKey, 'key'> & { created_by: string }
type Config = { signup: boolean; ingest_url: string; grpc_url: string }

// Taken once, when the module first renders after sign-up: a reload must not show them again.
let welcomeKeys: FreshKey[] | null = null

type Section = 'overview' | 'connect' | 'keys' | 'members' | 'roles' | 'sourcemaps' | 'secrets' | 'report' | 'setup' | 'history' | 'audit' | 'retention' | 'security' | 'provisioning' | 'account' | 'projects'
const SECTIONS: { group: string; items: { id: Section; label: string; icon: LucideIcon }[] }[] = [
  {
    group: 'This project',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutGrid },
      { id: 'connect', label: 'Connect data', icon: Plug },
      { id: 'keys', label: 'API keys', icon: KeyRound },
      { id: 'members', label: 'Members', icon: Users },
      { id: 'roles', label: 'Roles and access', icon: ShieldCheck },
      { id: 'sourcemaps', label: 'Source maps', icon: Braces },
      { id: 'secrets', label: 'Secrets', icon: KeyRound },
      { id: 'report', label: 'Weekly report', icon: Inbox },
      { id: 'setup', label: 'Setup as a file', icon: Braces },
      { id: 'history', label: 'Setup history', icon: ScrollText },
      { id: 'audit', label: 'Audit log', icon: ScrollText },
    ],
  },
  {
    group: 'This server',
    items: [
      { id: 'retention', label: 'Data retention', icon: Server },
      { id: 'security', label: 'Security', icon: ShieldCheck },
      { id: 'provisioning', label: 'Provisioning', icon: Users },
    ],
  },
  {
    group: 'You',
    items: [
      { id: 'account', label: 'Account', icon: UserRound },
      { id: 'projects', label: 'Your projects', icon: FolderKanban },
    ],
  },
]
const HEADINGS: Record<Section, [string, string]> = {
  overview: ['Overview', 'This project at a glance: who is in it, how data gets in, and what arrived today.'],
  connect: ['Connect data', 'Where your services send telemetry, and how, in the language they are written in.'],
  keys: ['API keys', 'Ingest keys send telemetry and can ship inside apps. Query keys use the whole API, changes included, so keep them private.'],
  members: ['Members', 'Everyone here reads everything in the project; their role says what else they may change.'],
  roles: ['Roles and access', 'What each role may change. Admin always may do everything, so the project can never lock itself out.'],
  sourcemaps: ['Source maps', 'Turn minified browser stack traces back into your own files, lines and code.'],
  secrets: ['Secrets', 'API keys and passwords that uptime checks send, kept encrypted and used as {{secret.name}} in their steps. Once saved, a value is never shown again.'],
  history: ['Setup history', 'Who changed which alert rule, on-call schedule or route, uptime check, dashboard, SLO or status page, and what they changed, field by field. Kept 400 days.'],
  setup: ['Setup as a file', 'This project’s dashboards, alerts, on-call, uptime checks, SLOs and status pages, exported and imported as one JSON file.'],
  report: ['Weekly report', 'A weekly email on how this project held up: incidents, how fast they were handled, deploys that made things worse, and the action items still open.'],
  audit: ['Audit log', 'Who changed what, who signed in, and what was refused: the record HIPAA and SOC 2 reviews ask for.'],
  provisioning: ['Provisioning', 'Accounts and groups from your identity provider (SCIM), and the project roles its groups grant. These apply to every project on this server.'],
  security: ['Security', 'What the audit trail records, and when sign-ins end on their own. These apply to every project on this server.'],
  retention: ['Data retention', 'How long this server keeps each kind of data, for every project on it, and when older data moves to object storage.'],
  account: ['Account', 'You, as you sign in, wherever you are signed in.'],
  projects: ['Your projects', 'Each project keeps its own data, keys, dashboards, alerts and team.'],
}

export function SettingsPage() {
  const search = useSearch({ from: '/settings' })
  const navigate = useNavigate({ from: '/settings' })
  welcomeKeys ??= search.welcome ? takeFreshKeys() : []
  const project = useCurrentProject()
  const canKeys = useCan('keys:manage')
  const canMembers = useCan('members:manage')
  const canRoles = useCan('roles:manage')
  const canAlerts = useCan('alerts:write')
  const canDashboards = useCan('dashboards:write')
  const canSlos = useCan('slos:write')
  const config = useQuery({ queryKey: ['auth-config'], queryFn: () => api<Config>('/v1/auth/config') })
  const ingestKey = welcomeKeys.find((k) => k.scope === 'ingest')?.key
  const self = project?.kind === 'self'
  const section: Section = search.section ?? (welcomeKeys.length ? 'connect' : 'overview')
  const go = (id: Section) => navigate({ search: (s) => ({ ...s, section: id }), replace: true })
  const [title, lead] = HEADINGS[section]

  return (
    <>
      <PageBar title="Settings" />
      <div className="grid w-full flex-1 lg:min-h-[calc(100svh-4.5rem)] lg:grid-cols-[260px_minmax(0,1fr)]">
        <div className="border-b bg-card/40 lg:border-r lg:border-b-0">
        <nav aria-label="Settings" className="px-4 py-6 lg:sticky lg:top-16">
          <div className="mb-5 grid gap-1 px-2">
            <span className="truncate text-[14px] font-semibold tracking-[-0.01em]">{project?.name ?? 'No project'}</span>
            <span className="text-[12px] text-muted-foreground">{project?.role ? `You are ${/^[aeiou]/i.test(project.role) ? 'an' : 'a'} ${project.role}` : self ? 'Opklar\u2019s own telemetry' : ''}</span>
          </div>
          {SECTIONS.map((g) => (
            <div key={g.group} className="mb-5">
              <div className="mb-1 px-2 text-[11px] font-medium tracking-wide text-faint uppercase">{g.group}</div>
              {g.items
                .filter((i) => !(self && (i.id === 'members' || i.id === 'roles')))
                .map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    aria-current={section === i.id ? 'page' : undefined}
                    onClick={() => go(i.id)}
                    className={cn('flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-muted-foreground hover:bg-secondary hover:text-foreground', section === i.id && 'bg-secondary font-medium text-foreground')}
                  >
                    <i.icon className={cn('size-4 text-faint', section === i.id && 'text-primary')} />
                    {i.label}
                  </button>
                ))}
            </div>
          ))}
          <Link to="/preferences" className="flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-secondary hover:text-foreground">
            <SlidersHorizontal className="size-4 text-faint" />
            Preferences
          </Link>
        </nav>
        </div>
        <section aria-labelledby="settings-title" className="grid min-w-0 content-start gap-5 px-6 py-8 lg:px-10">
          <header className="grid gap-1.5 border-b pb-5">
            <h2 id="settings-title" className="text-[22px] font-semibold tracking-[-0.02em]">{title}</h2>
            <p className="max-w-2xl text-[13px] text-muted-foreground">{lead}</p>
          </header>
          {welcomeKeys.length > 0 && section === 'connect' && <Welcome keys={welcomeKeys} />}
          {section === 'overview' && project && <Overview projectId={project.id} self={self} onGo={go} />}
          {section === 'connect' && (
            <Panel bodyClassName="grid gap-4 p-5">
              <Connect config={config.data} ingestKey={ingestKey} />
              <Link to="/welcome" className="text-[12.5px] text-primary hover:underline">Guides for Kubernetes, hosts, log files and more, with live checking that data arrives →</Link>
            </Panel>
          )}
          {section === 'keys' && project && <Keys projectId={project.id} admin={canKeys && !self} />}
          {section === 'members' && project && !self && <Members projectId={project.id} projectName={project.name} admin={canMembers} />}
          {section === 'roles' && project && !self && <Roles projectId={project.id} editable={canRoles} />}
          {section === 'sourcemaps' && <SourceMaps />}
          {section === 'secrets' && project && !self && <SecretsSettings editable={canAlerts} />}
          {section === 'report' && project && !self && <WeeklyReportSettings editable={canAlerts} />}
          {section === 'setup' && project && !self && <SetupFile editable={canAlerts && canDashboards && canSlos} />}
          {section === 'history' && project && !self && <SetupHistory editable={canAlerts} />}
          {section === 'audit' && <AuditSection />}
          {section === 'retention' && <RetentionSettings />}
          {section === 'security' && <SecuritySettings />}
          {section === 'provisioning' && <ProvisioningSettings />}
          {section === 'account' && <AccountSection />}
          {section === 'projects' && <Projects />}
        </section>
      </div>
    </>
  )
}

type Usage = { days: { spans: number; logs: number; metric_points: number; events: number }[] }

/** The landing section: the project's name and id, its people and keys, and what it received today. */
function Overview({ projectId, self, onGo }: { projectId: string; self: boolean; onGo: (s: Section) => void }) {
  const project = useCurrentProject()
  const usage = useApi<Usage>('/v1/usage', { days: 1 })
  const members = useApi<{ members: unknown[] }>(self ? null : `/v1/projects/${projectId}/members`)
  const keys = useApi<{ keys: unknown[] }>(`/v1/projects/${projectId}/keys`)
  const today = usage.data?.days.at(-1)
  const figures = [
    { label: 'Spans today', value: today?.spans },
    { label: 'Logs today', value: today?.logs },
    { label: 'Metric points today', value: today?.metric_points },
    { label: 'Events today', value: today?.events },
  ]
  return (
    <div className="grid gap-5">
      <Panel bodyClassName="grid gap-px overflow-hidden rounded-[inherit] bg-border sm:grid-cols-3">
        <Fact label="Project">{project?.name}</Fact>
        <Fact label="Project id">
          <span className="flex items-center gap-1">
            <span className="num truncate text-[12.5px]">{projectId}</span>
            <CopyButton value={projectId} label="project id" />
          </span>
        </Fact>
        <Fact label="Created">{project ? ago(project.created_at) : ''}</Fact>
      </Panel>
      <StatStrip loading={usage.isLoading}>
        {figures.map((f) => (
          <Stat key={f.label} label={f.label} value={compact(f.value ?? 0)} />
        ))}
      </StatStrip>
      <div className="grid gap-3 sm:grid-cols-3">
        <Shortcut title="Connect data" detail="Endpoints and guides for every language and platform." onClick={() => onGo('connect')} />
        <Shortcut title="API keys" detail={keys.data ? `${keys.data.keys.length} key${keys.data.keys.length === 1 ? '' : 's'} in use.` : 'Create and revoke keys.'} onClick={() => onGo('keys')} />
        {!self && <Shortcut title="Members" detail={members.data ? `${members.data.members.length} ${members.data.members.length === 1 ? 'person' : 'people'} in this project.` : 'Invite people with a role.'} onClick={() => onGo('members')} />}
      </div>
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1 bg-card px-4 py-3">
      <span className="text-[11.5px] text-muted-foreground">{label}</span>
      <span className="truncate text-[13.5px] font-medium">{children}</span>
    </div>
  )
}

function Shortcut({ title, detail, onClick }: { title: string; detail: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="group grid gap-1 rounded-lg border bg-card p-4 text-left transition-colors hover:border-input">
      <span className="flex items-center justify-between text-[13.5px] font-medium">
        {title}
        <ArrowRight className="size-3.5 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
      </span>
      <span className="text-[12.5px] text-muted-foreground">{detail}</span>
    </button>
  )
}

function Welcome({ keys }: { keys: FreshKey[] }) {
  return (
    <section className="rounded-md border border-primary/40 bg-primary/5 p-4">
      <div className="flex items-center gap-2 text-[14px] font-medium">
        <ShieldCheck className="size-4 text-primary" /> Your project is ready
      </div>
      <p className="mt-1 text-[12.5px] text-muted-foreground">
        These keys are shown <strong className="text-foreground">this once</strong>: copy them somewhere safe now. Only a hash of each is stored, so they cannot be shown again; you can always create new ones below.
      </p>
      <div className="mt-3 grid gap-2">
        {keys.map((k) => (
          <Secret key={k.id} label={k.scope === 'ingest' ? 'Ingest key: send telemetry' : 'Query key: read data programmatically'} value={k.key} />
        ))}
      </div>
    </section>
  )
}

// Every OpenTelemetry SDK reads the same environment variables, so one block works for any language.
const LANGUAGES = [
  { value: 'env', label: 'Any language' },
  { value: 'node', label: 'Node.js' },
  { value: 'python', label: 'Python' },
  { value: 'go', label: 'Go' },
  { value: 'java', label: 'Java' },
  { value: 'dotnet', label: '.NET' },
  { value: 'curl', label: 'curl' },
] as const
type Language = (typeof LANGUAGES)[number]['value']

function Connect({ config, ingestKey }: { config?: Config; ingestKey?: string }) {
  const [language, setLanguage] = useState<Language>('env')
  const url = config?.ingest_url ?? 'http://localhost:8080'
  const key = ingestKey ?? '<your ingest key>'
  const env = `OTEL_EXPORTER_OTLP_ENDPOINT=${url}
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_HEADERS=x-api-key=${key}
OTEL_SERVICE_NAME=my-service`
  const snippets: Record<Language, { note: string; code: string }> = {
    env: { note: 'Set these where your service runs. Every OpenTelemetry SDK reads them, in every language.', code: env },
    node: {
      note: 'Auto-instrumentation for HTTP, databases and more, with the variables above.',
      code: `npm install @opentelemetry/auto-instrumentations-node
${env.split('\n').map((l) => `export ${l}`).join('\n')}
node --require @opentelemetry/auto-instrumentations-node/register app.js`,
    },
    python: {
      note: 'The opentelemetry-instrument wrapper instruments popular libraries without code changes.',
      code: `pip install opentelemetry-distro opentelemetry-exporter-otlp
opentelemetry-bootstrap -a install
${env.split('\n').map((l) => `export ${l}`).join('\n')}
opentelemetry-instrument python app.py`,
    },
    go: {
      note: 'The otlptracehttp exporter reads the same variables.',
      code: `go get go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp
${env.split('\n').map((l) => `export ${l}`).join('\n')}
# exporter, _ := otlptracehttp.New(ctx) // picks up the endpoint and headers above`,
    },
    java: {
      note: 'The Java agent instruments the JVM at startup.',
      code: `curl -sLO https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar
${env.split('\n').map((l) => `export ${l}`).join('\n')}
java -javaagent:opentelemetry-javaagent.jar -jar app.jar`,
    },
    dotnet: {
      note: 'Automatic instrumentation for .NET applications.',
      code: `curl -sSfL https://github.com/open-telemetry/opentelemetry-dotnet-instrumentation/releases/latest/download/otel-dotnet-auto-install.sh | sh
${env.split('\n').map((l) => `export ${l}`).join('\n')}
. $HOME/.otel-dotnet-auto/instrument.sh && dotnet run`,
    },
    curl: {
      note: 'Send one log line by hand, to see it arrive in Logs.',
      code: `curl -X POST ${url}/v1/logs \\
  -H 'content-type: application/json' -H 'x-api-key: ${key}' \\
  -d '{"resourceLogs":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"hello"}}]},"scopeLogs":[{"logRecords":[{"severityNumber":9,"body":{"stringValue":"hello from curl"}}]}]}]}'`,
    },
  }
  const s = snippets[language]
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        <Endpoint label="OTLP over HTTP (traces, logs, metrics)" value={url} />
        <Endpoint label="OTLP over gRPC" value={config?.grpc_url ?? 'localhost:50051'} />
      </div>
      <div className="grid gap-2">
        <Segmented label="Language" value={language} onChange={setLanguage} options={[...LANGUAGES]} />
        <p className="text-[12px] text-muted-foreground">{s.note}</p>
        <CodeBlock code={s.code} />
      </div>
    </>
  )
}

function Keys({ projectId, admin }: { projectId: string; admin: boolean }) {
  const path = `/v1/projects/${projectId}/keys`
  const keys = useApi<{ keys: KeyInfo[] }>(path)
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<FreshKey | null>(null)
  const [revoking, setRevoking] = useState<KeyInfo | null>(null)
  const refresh = () => queryClient.invalidateQueries({ queryKey: [path] })

  return (
    <Panel
      title={<span className="text-muted-foreground">{keys.data ? `${keys.data.keys.length} key${keys.data.keys.length === 1 ? '' : 's'}` : 'Keys'}</span>}
      actions={
        admin && (
          <Button size="sm" variant="outline" className="h-6 gap-1.5 rounded-md px-2 text-[11.5px]" onClick={() => setCreating(true)}>
            <Plus className="size-3.5" /> New key
          </Button>
        )
      }
      bodyClassName="p-1"
    >
      <DataTable
        rows={keys.data?.keys ?? []}
        rowKey={(k) => k.id}
        empty={<Empty icon={<KeyRound className="size-5" />} title="No keys">Create an ingest key to send telemetry, or a query key to read data from scripts.</Empty>}
        columns={[
          { key: 'name', header: 'Name', cell: (k) => <span className="font-medium">{k.name}</span>, sort: (k) => k.name },
          { key: 'scope', header: 'Can', cell: (k) => <span className="text-muted-foreground">{k.scope === 'ingest' ? 'send telemetry' : 'read data'}</span>, sort: (k) => k.scope },
          { key: 'prefix', header: 'Key', cell: (k) => <span className="num text-muted-foreground">{k.prefix}</span> },
          { key: 'created', header: 'Created', align: 'right', cell: (k) => <span className="text-muted-foreground">{ago(k.created_at)}</span>, sort: (k) => k.created_at },
          {
            key: 'revoke',
            header: '',
            align: 'right',
            cell: (k) =>
              admin && (
                <Button variant="ghost" size="icon" className="size-7 rounded-md text-muted-foreground hover:text-error" aria-label={`Revoke ${k.name}`} onClick={() => setRevoking(k)}>
                  <Trash2 className="size-3.5" />
                </Button>
              ),
          },
        ]}
      />
      {creating && (
        <NewKey
          projectId={projectId}
          onClose={() => setCreating(false)}
          onCreated={(k) => {
            setCreating(false)
            setCreated(k)
            refresh()
          }}
        />
      )}
      <Dialog open={!!created} onOpenChange={(open) => !open && setCreated(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Copy your new key</DialogTitle>
            <DialogDescription>It is shown this once. Only its hash is stored.</DialogDescription>
          </DialogHeader>
          {created && <Secret label={created.name} value={created.key} />}
          <DialogFooter>
            <Button size="sm" onClick={() => setCreated(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!revoking} onOpenChange={(open) => !open && setRevoking(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Revoke {revoking?.name}?</DialogTitle>
            <DialogDescription>Anything using it is refused within 10 seconds. This cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRevoking(null)}>Cancel</Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={async () => {
                await api(`${path}/${revoking!.id}`, {}, { method: 'DELETE' }).then(() => toast.success('Key revoked'), (e: Error) => toast.error(e.message))
                setRevoking(null)
                refresh()
              }}
            >
              Revoke
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  )
}

type Member = { id: string; email: string; name: string; role: Role; deactivated?: boolean }
type Invite = { id: string; email: string; role: Role; created_at: string; expires_at: string }

type RoleDef = { id: string; name: string; description: string; scopes: Scope[]; builtin?: boolean; members: number }
type RolesInfo = { roles: RoleDef[]; scopes: { id: Scope; description: string }[] }
const useRoles = (projectId: string) => useApi<RolesInfo>(`/v1/projects/${projectId}/roles`)

function RoleSelect({ roles, value, onChange, label }: { roles: RoleDef[]; value: Role; onChange: (role: Role) => void; label: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-7 w-[112px] rounded-md text-[12px]" aria-label={label}>
        <SelectValue>{roles.find((r) => r.id === value)?.name ?? value}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        {roles.map((r) => (
          <SelectItem key={r.id} value={r.id} className="text-[12.5px]">
            <span className="grid leading-tight">
              <span>{r.name}</span>
              {r.description && <span className="text-[11px] text-faint">{r.description}</span>}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Each role of the project against every scope: what it allows, changed in place by those who may. */
function Roles({ projectId, editable }: { projectId: string; editable: boolean }) {
  const info = useRoles(projectId)
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [deleting, setDeleting] = useState<RoleDef | null>(null)
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: [`/v1/projects/${projectId}/roles`] }), queryClient.invalidateQueries({ queryKey: ['account'] })])
  const roles = info.data?.roles ?? []
  const toggle = (role: RoleDef, scope: Scope, on: boolean) =>
    api(`/v1/projects/${projectId}/roles/${role.id}`, {}, { method: 'PUT', body: { name: role.name, description: role.description, scopes: on ? [...role.scopes, scope] : role.scopes.filter((s) => s !== scope) } }).then(refresh, (err: Error) => toast.error(err.message))
  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    await api(`/v1/projects/${projectId}/roles`, {}, { method: 'POST', body: { name: name.trim(), scopes: [] } }).then(
      () => {
        setName('')
        toast.success('Role created: tick what it may do')
      },
      (err: Error) => toast.error(err.message),
    )
    refresh()
  }
  const remove = async (role: RoleDef) => {
    await api(`/v1/projects/${projectId}/roles/${role.id}`, {}, { method: 'DELETE' }).catch((err: Error) => toast.error(err.message))
    setDeleting(null)
    refresh()
  }
  return (
    <Panel bodyClassName="grid gap-3 p-4">
      <div className="scrollbar-thin overflow-x-auto rounded-md border">
        <table className="w-full text-[12.5px]">
          <thead>
            <tr className="border-b">
              <th scope="col" className="px-3 py-2 text-left font-normal text-faint">Allows</th>
              {roles.map((role) => (
                <th key={role.id} scope="col" className="min-w-[96px] px-2 py-2 text-center align-bottom font-normal">
                  <span className="group inline-flex items-center gap-1">
                    <span className="font-medium text-foreground" title={role.description}>{role.name}</span>
                    {editable && !role.builtin && (
                      <button type="button" aria-label={`Delete the ${role.name} role`} className="rounded-[3px] p-0.5 text-faint hover:text-error" onClick={() => setDeleting(role)}>
                        <Trash2 className="size-3" />
                      </button>
                    )}
                  </span>
                  <span className="block text-[11px] text-faint">{role.members === 1 ? '1 member' : `${role.members} members`}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {(info.data?.scopes ?? []).map((scope) => (
              <tr key={scope.id}>
                <th scope="row" className="px-3 py-1.5 text-left font-normal">
                  {scope.description}
                  <span className="num ml-2 text-[11px] text-faint">{scope.id}</span>
                </th>
                {roles.map((role) => (
                  <td key={role.id} className="px-2 py-1.5 text-center">
                    <Checkbox
                      checked={role.scopes.includes(scope.id)}
                      disabled={!editable || role.id === 'admin'}
                      onCheckedChange={(on) => toggle(role, scope.id, on === true)}
                      aria-label={`${role.name}: ${scope.description}`}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editable && (
        <form onSubmit={create} className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="On-call, Analyst…" aria-label="New role name" className="h-8 max-w-xs text-[13px]" />
          <Button type="submit" size="sm" variant="outline" className="h-8 gap-1.5 rounded-md text-[12px]" disabled={!name.trim()}>
            <Plus className="size-3.5" /> New role
          </Button>
        </form>
      )}
      <Dialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete the {deleting?.name} role?</DialogTitle>
            <DialogDescription>Members must have another role first. Pending invitations for it join as viewers.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="destructive" size="sm" onClick={() => deleting && remove(deleting)}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  )
}

/** Who can see this project, what each may do, and invitations for others to join it. */
function Members({ projectId, projectName, admin }: { projectId: string; projectName: string; admin: boolean }) {
  const me = useAccount().data?.user
  const queryClient = useQueryClient()
  const members = useApi<{ members: Member[] }>(`/v1/projects/${projectId}/members`)
  const invites = useApi<{ invites: Invite[] }>(`/v1/projects/${projectId}/invites`)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('editor')
  const roles = useRoles(projectId).data?.roles ?? []
  const roleName = (id: Role) => roles.find((r) => r.id === id)?.name ?? id
  const [link, setLink] = useState<{ email: string; url: string; emailed: boolean } | null>(null)
  const [removing, setRemoving] = useState<Member | null>(null)
  const refresh = () => {
    // Member counts per role change too.
    queryClient.invalidateQueries({ queryKey: [`/v1/projects/${projectId}/roles`] })
    queryClient.invalidateQueries({ queryKey: [`/v1/projects/${projectId}/members`] })
    queryClient.invalidateQueries({ queryKey: [`/v1/projects/${projectId}/invites`] })
  }
  const invite = async (e: React.FormEvent) => {
    e.preventDefault()
    const created = await api<Invite & { invite: string; emailed: boolean }>(`/v1/projects/${projectId}/invites`, {}, { method: 'POST', body: { email, role } }).catch((err: Error) => {
      toast.error(err.message)
      return null
    })
    if (!created) return
    setLink({ email: created.email, url: `${location.origin}/console/#invite=${created.invite}`, emailed: created.emailed })
    setEmail('')
    refresh()
  }
  const remove = async (m: Member) => {
    await api(`/v1/projects/${projectId}/members/${m.id}`, {}, { method: 'DELETE' }).catch((err: Error) => toast.error(err.message))
    setRemoving(null)
    if (m.id === me?.id) {
      setProject(null)
      await queryClient.invalidateQueries({ queryKey: ['account'] })
    } else refresh()
  }
  const changeRole = (m: Member, next: Role) =>
    api(`/v1/projects/${projectId}/members/${m.id}`, {}, { method: 'PUT', body: { role: next } }).then(
      async () => {
        refresh()
        if (m.id === me?.id) await queryClient.invalidateQueries({ queryKey: ['account'] })
      },
      (err: Error) => toast.error(err.message),
    )
  const pending = invites.data?.invites ?? []
  return (
    <Panel bodyClassName="grid gap-3 p-4">
      <ul className="divide-y rounded-md border text-[12.5px]">
        {(members.data?.members ?? []).map((m) => (
          <li key={m.id} className="flex items-center gap-3 px-3 py-2">
            <Avatar user={m} className="size-6 bg-secondary text-[11px] text-foreground" />
            <span className="min-w-0 flex-1">
              <span className="font-medium">{m.name}</span>
              {m.id === me?.id && <span className="ml-1.5 text-faint">(you)</span>}
              <span className="block truncate text-muted-foreground">
                {m.email}
                {m.deactivated && <span className="ml-2 rounded-[3px] bg-secondary px-1.5 py-0.5 text-[11px] text-faint" title="Deactivated by your identity provider: cannot sign in">Deactivated</span>}
              </span>
            </span>
            {admin ? <RoleSelect roles={roles} value={m.role} onChange={(r) => changeRole(m, r)} label={`Role of ${m.name}`} /> : <span className="text-[12px] text-muted-foreground">{roleName(m.role)}</span>}
            {(admin || m.id === me?.id) && (
              <Button variant="ghost" size="sm" className="h-7 rounded-md text-[12px] text-muted-foreground hover:text-error" onClick={() => setRemoving(m)}>
                {m.id === me?.id ? 'Leave' : 'Remove'}
              </Button>
            )}
          </li>
        ))}
        {pending.map((i) => (
          <li key={i.id} className="flex items-center gap-3 px-3 py-2">
            <span className="grid size-6 place-items-center rounded-full border border-dashed text-[11px] text-faint">?</span>
            <span className="min-w-0 flex-1">
              <span className="text-muted-foreground">{i.email}</span>
              <span className="block text-faint">
                invited as {roleName(i.role)} {ago(i.created_at)}, link works until {formatTime(new Date(i.expires_at), { dateStyle: 'medium' })}
              </span>
            </span>
            {admin && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 rounded-md text-[12px] text-muted-foreground hover:text-error"
              onClick={() => api(`/v1/projects/${projectId}/invites/${i.id}`, {}, { method: 'DELETE' }).then(refresh, (err: Error) => toast.error(err.message))}
            >
              Revoke
            </Button>
            )}
          </li>
        ))}
      </ul>
      {admin ? (
        <form onSubmit={invite} className="flex gap-2">
          <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@company.com" aria-label="Email to invite" className="h-8 max-w-sm text-[13px]" />
          <RoleSelect roles={roles} value={role} onChange={setRole} label="Role for the invitation" />
          <Button type="submit" size="sm" variant="outline" className="h-8 gap-1.5 rounded-md text-[12px]" disabled={!email}>
            <Plus className="size-3.5" /> Invite
          </Button>
        </form>
      ) : (
        <p className="text-[12px] text-faint">Your role does not allow inviting people or changing roles.</p>
      )}
      <Dialog open={!!link} onOpenChange={(open) => !open && setLink(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{link?.emailed ? `Invitation emailed to ${link.email}` : `Send this link to ${link?.email}`}</DialogTitle>
            <DialogDescription>
              {link?.emailed ? 'If it does not arrive, send them this link instead. ' : ''}It works once, for that address only, for 7 days. It is shown this once; only its hash is
              stored.
            </DialogDescription>
          </DialogHeader>
          {link && <Secret label="Invitation link" value={link.url} />}
          <DialogFooter>
            <Button size="sm" onClick={() => setLink(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{removing?.id === me?.id ? `Leave ${projectName}?` : `Remove ${removing?.name}?`}</DialogTitle>
            <DialogDescription>
              {removing?.id === me?.id ? 'You lose access at once; a member can invite you back.' : 'They lose access to this project at once. Their own projects are not affected.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRemoving(null)}>Cancel</Button>
            <Button variant="destructive" size="sm" onClick={() => removing && remove(removing)}>
              {removing?.id === me?.id ? 'Leave' : 'Remove'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  )
}

function NewKey({ projectId, onClose, onCreated }: { projectId: string; onClose: () => void; onCreated: (k: FreshKey) => void }) {
  const [name, setName] = useState('')
  const [scope, setScope] = useState<'ingest' | 'query'>('ingest')
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New API key</DialogTitle>
          <DialogDescription>Name it after where it will be used, so you know what to revoke later.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault()
            await api<FreshKey>(`/v1/projects/${projectId}/keys`, {}, { method: 'POST', body: { name: name.trim(), scope } }).then(onCreated, (err: Error) => toast.error(err.message))
          }}
        >
          <Input autoFocus required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="checkout service, production" aria-label="Key name" className="h-8 rounded-md text-[12.5px]" />
          <Segmented
            label="Scope"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'ingest', label: 'Send telemetry' },
              { value: 'query', label: 'Read data' },
            ]}
          />
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose}>Cancel</Button>
            <Button type="submit" size="sm" disabled={!name.trim()}>Create key</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Projects() {
  const account = useAccount()
  const current = useCurrentProject()
  const canRename = useCan('project:manage')
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [newName, setNewName] = useState('')
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['account'] })
  return (
    <Panel bodyClassName="grid gap-4 p-4">
      <p className="text-[12.5px] text-muted-foreground">
        A project keeps its data, dashboards, alerts and keys apart from every other. Use one per product or environment. You are in <strong className="text-foreground">{current?.name}</strong>.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {canRename && current?.kind !== 'self' && (
        <Row label="Rename this project">
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault()
              if (!current) return
              await api(`/v1/projects/${current.id}`, {}, { method: 'PUT', body: { name: name.trim() } }).then(() => toast.success('Renamed'), (err: Error) => toast.error(err.message))
              setName('')
              refresh()
            }}
          >
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder={current?.name} aria-label="Project name" className="h-8 rounded-md text-[12.5px]" />
            <Button type="submit" size="sm" variant="outline" className="h-8" disabled={!name.trim()}>Save</Button>
          </form>
        </Row>
        )}
        <Row label="New project">
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault()
              const p = await api<{ id: string }>('/v1/projects', {}, { method: 'POST', body: { name: newName.trim() } }).catch((err: Error) => {
                toast.error(err.message)
                return null
              })
              setNewName('')
              if (!p) return
              await refresh()
              setProject(p.id)
              queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'account' })
              toast.success('Project created: create its keys below')
            }}
          >
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={100} placeholder="staging" aria-label="New project name" className="h-8 rounded-md text-[12.5px]" />
            <Button type="submit" size="sm" variant="outline" className="h-8" disabled={!newName.trim()}>Create</Button>
          </form>
        </Row>
      </div>
      <p className="text-[11.5px] text-faint">{account.data?.projects.length ?? 0} projects on your account.</p>
    </Panel>
  )
}

function AccountSection() {
  const required2fa = useQuery({ queryKey: ['auth-config'], queryFn: () => api<{ require_2fa?: boolean }>('/v1/auth/config') }).data?.require_2fa
  const account = useAccount()
  const queryClient = useQueryClient()
  const user = account.data?.user
  const [name, setName] = useState(user?.name ?? '')
  const [title, setTitle] = useState(user?.title ?? '')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const sessions = useApi<{ sessions: { id: string; created_at: string; last_seen: string; user_agent: string; current: boolean }[] }>('/v1/auth/me/sessions')
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['account'] })
  if (!user) return null
  const dirty = name.trim() !== user.name || title.trim() !== (user.title ?? '')

  // The picture is cut to a centred square and made 256 pixels wide here, so the server only keeps a small image.
  const upload = async (file: File) => {
    if (!file.type.startsWith('image/')) return toast.error('Choose an image file')
    setBusy(true)
    try {
      const bitmap = await createImageBitmap(file)
      const side = Math.min(bitmap.width, bitmap.height)
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 256
      canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256)
      const image = canvas.toDataURL('image/webp', 0.86)
      await api('/v1/auth/me/avatar', {}, { method: 'PUT', body: { image: image.startsWith('data:image/webp') ? image : canvas.toDataURL('image/jpeg', 0.86) } })
      await refresh()
      toast.success('Picture updated')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not use that picture')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-3">
      <Panel title="Profile" bodyClassName="grid gap-5 p-4 sm:grid-cols-[auto_minmax(0,1fr)]">
        <div className="grid justify-items-center gap-2">
          <Avatar user={user} className="size-20 text-[28px]" />
          <label className={cn('cursor-pointer text-[12px] text-primary hover:underline', busy && 'pointer-events-none opacity-50')}>
            {user.avatar ? 'Change picture' : 'Add a picture'}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </label>
          {user.avatar && (
            <button type="button" className="text-[11.5px] text-muted-foreground hover:text-foreground" onClick={async () => { await api('/v1/auth/me/avatar', {}, { method: 'DELETE' }); await refresh() }}>
              Remove
            </button>
          )}
        </div>
        <form
          className="grid content-start gap-3"
          onSubmit={async (e) => {
            e.preventDefault()
            await api('/v1/auth/me/profile', {}, { method: 'PUT', body: { name: name.trim(), title: title.trim() } }).then(
              async () => { await refresh(); toast.success('Profile saved') },
              (err: Error) => toast.error(err.message),
            )
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-[12px] text-muted-foreground">Name<Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="h-8 text-[13px] text-foreground" /></label>
            <label className="grid gap-1 text-[12px] text-muted-foreground">Title<Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Platform engineer" className="h-8 text-[13px] text-foreground" /></label>
          </div>
          <div className="grid gap-1 text-[12px] text-muted-foreground">
            Email
            <span className="flex items-center gap-2 text-[13px] text-foreground">{user.email}{user.verified ? <span className="text-[11px] text-ok">confirmed</span> : <span className="text-[11px] text-warn">not confirmed yet</span>}</span>
          </div>
          <Button type="submit" size="sm" className="h-8 w-fit" disabled={!dirty || !name.trim()}>Save profile</Button>
        </form>
      </Panel>

      <Panel title="Password" bodyClassName="p-4">
        <form
          className="grid max-w-md gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            await api('/v1/auth/password', {}, { method: 'PUT', body: { current, next } }).then(
              () => {
                toast.success('Password changed; your other sessions were signed out')
                setCurrent('')
                setNext('')
                sessions.refetch()
              },
              (err: Error) => toast.error(err.message),
            )
          }}
        >
          <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Current password" aria-label="Current password" className="h-8 rounded-md text-[12.5px]" />
          <Input type="password" autoComplete="new-password" minLength={12} value={next} onChange={(e) => setNext(e.target.value)} placeholder="New password, 12 characters or more" aria-label="New password" className="h-8 rounded-md text-[12.5px]" />
          <Button type="submit" size="sm" variant="outline" className="h-8 w-fit" disabled={!current || next.length < 12}>Change password</Button>
        </form>
      </Panel>

      <TwoFactor required={!!required2fa} />

      <Panel
        title="Where you are signed in"
        actions={
          (sessions.data?.sessions.length ?? 0) > 1 && (
            <Button variant="outline" size="sm" className="h-7 text-[12px]" onClick={async () => {
              const { ended } = await api<{ ended: number }>('/v1/auth/me/sessions', {}, { method: 'DELETE' })
              toast.success(`Signed out of ${ended} other ${ended === 1 ? 'browser' : 'browsers'}`)
              sessions.refetch()
            }}>Sign out everywhere else</Button>
          )
        }
        bodyClassName="p-1"
      >
        {sessions.isLoading ? <Loading rows={2} /> : (
          <ul className="grid">
            {(sessions.data?.sessions ?? []).map((s) => (
              <li key={s.id} className="flex items-center gap-3 border-b px-3 py-2.5 last:border-0">
                <span className={cn('size-2 shrink-0 rounded-full', s.current ? 'bg-ok' : 'bg-faint')} />
                <div className="grid min-w-0 flex-1">
                  <span className="text-[13px]">{device(s.user_agent)}{s.current && <span className="ml-2 text-[11px] text-ok">this browser</span>}</span>
                  <span className="text-[11.5px] text-muted-foreground">signed in {ago(s.created_at)} · last used {s.current ? 'now' : ago(s.last_seen)}</span>
                </div>
                {!s.current && (
                  <Button variant="ghost" size="sm" className="h-7 text-[12px]" onClick={async () => { await api(`/v1/auth/me/sessions/${s.id}`, {}, { method: 'DELETE' }); sessions.refetch() }}>Sign out</Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}

/** A browser, in words, from its user agent: "Chrome on macOS". */
function device(ua: string) {
  if (!ua) return 'A browser'
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl|node|python/i.test(ua) ? 'A script' : 'A browser'
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} on ${os}` : browser
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid content-start gap-1.5">
      <span className="text-[11px] font-medium tracking-[0.04em] text-faint uppercase">{label}</span>
      {children}
    </div>
  )
}





/** The trail of this project; the server's owner can also switch to sign-ins and server settings. */
function AuditSection() {
  const owner = useApi<{ can_edit: boolean }>('/v1/server/security').data?.can_edit ?? false
  const allowed = useCan('audit:read')
  if (!allowed && !owner) return <p className="rounded-md border bg-card px-3 py-2 text-[12.5px] text-muted-foreground">Your role in this project does not include reading the audit trail. Admins can, and can grant it to other roles under Roles and access.</p>
  return <AuditLog owner={owner} project={allowed} />
}
