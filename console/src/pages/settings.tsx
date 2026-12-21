import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import { Check, Copy, KeyRound, Plus, ShieldCheck, Trash2 } from '@/components/icons'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { DataTable, Empty, Panel, Segmented } from '@/components/kit'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'
import { ago } from '@/lib/format'
import { type FreshKey, type Role, type Scope, setProject, takeFreshKeys, useAccount, useCan, useCurrentProject } from '@/lib/session'

type KeyInfo = Omit<FreshKey, 'key'> & { created_by: string }
type Config = { signup: boolean; ingest_url: string; grpc_url: string }

// Taken once, when the module first renders after sign-up: a reload must not show them again.
let welcomeKeys: FreshKey[] | null = null

export function SettingsPage() {
  const search = useSearch({ from: '/settings' })
  welcomeKeys ??= search.welcome ? takeFreshKeys() : []
  const project = useCurrentProject()
  const canKeys = useCan('keys:manage')
  const canMembers = useCan('members:manage')
  const canRoles = useCan('roles:manage')
  const config = useQuery({ queryKey: ['auth-config'], queryFn: () => api<Config>('/v1/auth/config') })
  const ingestKey = welcomeKeys.find((k) => k.scope === 'ingest')?.key

  return (
    <>
      <PageBar title="Settings" />
      <div className="mx-auto grid max-w-5xl gap-4 p-4">
        {welcomeKeys.length > 0 && <Welcome keys={welcomeKeys} />}
        <Panel title="Connect your app" bodyClassName="grid gap-4 p-4">
          <Connect config={config.data} ingestKey={ingestKey} />
        </Panel>
        {project && <Keys projectId={project.id} admin={canKeys && project.kind !== 'self'} />}
        {project && project.kind !== 'self' && <Members projectId={project.id} projectName={project.name} admin={canMembers} />}
        {project && project.kind !== 'self' && <Roles projectId={project.id} editable={canRoles} />}
        <Projects />
        <AccountSection />
      </div>
    </>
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
      title={
        <span className="inline-flex items-center gap-2">
          <KeyRound className="size-3.5 text-faint" />
          API keys
        </span>
      }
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

type Member = { id: string; email: string; name: string; role: Role }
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
    <Panel title="Roles" bodyClassName="grid gap-3 p-4">
      <p className="text-[12.5px] text-muted-foreground">
        Every member reads everything in the project. A role says what else they may change. Admin always allows everything, so the project can never lock itself out.
      </p>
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
    <Panel title="Members" bodyClassName="grid gap-3 p-4">
      <p className="text-[12.5px] text-muted-foreground">
        Everyone here sees {projectName}'s data; what else each person may do comes from their role, below.
      </p>
      <ul className="divide-y rounded-md border text-[12.5px]">
        {(members.data?.members ?? []).map((m) => (
          <li key={m.id} className="flex items-center gap-3 px-3 py-2">
            <span className="grid size-6 place-items-center rounded-full bg-secondary text-[11px] font-medium uppercase">{m.name.slice(0, 1)}</span>
            <span className="min-w-0 flex-1">
              <span className="font-medium">{m.name}</span>
              {m.id === me?.id && <span className="ml-1.5 text-faint">(you)</span>}
              <span className="block truncate text-muted-foreground">{m.email}</span>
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
                invited as {roleName(i.role)} {ago(i.created_at)}, link works until {new Date(i.expires_at).toLocaleDateString()}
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
    <Panel title="Projects" bodyClassName="grid gap-4 p-4">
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
  const account = useAccount()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  return (
    <Panel title="Account" bodyClassName="grid gap-4 p-4 sm:grid-cols-2">
      <Row label="Signed in as">
        <p className="text-[13px]">
          {account.data?.user.name} <span className="text-muted-foreground">· {account.data?.user.email}</span>
        </p>
      </Row>
      <Row label="Change password">
        <form
          className="grid gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            await api('/v1/auth/password', {}, { method: 'PUT', body: { current, next } }).then(
              () => {
                toast.success('Password changed; your other sessions were signed out')
                setCurrent('')
                setNext('')
              },
              (err: Error) => toast.error(err.message),
            )
          }}
        >
          <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Current password" aria-label="Current password" className="h-8 rounded-md text-[12.5px]" />
          <Input type="password" autoComplete="new-password" minLength={12} value={next} onChange={(e) => setNext(e.target.value)} placeholder="New password, 12 characters or more" aria-label="New password" className="h-8 rounded-md text-[12.5px]" />
          <Button type="submit" size="sm" variant="outline" className="h-8 w-fit" disabled={!current || next.length < 12}>Change password</Button>
        </form>
      </Row>
    </Panel>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid content-start gap-1.5">
      <span className="text-[11px] font-medium tracking-[0.04em] text-faint uppercase">{label}</span>
      {children}
    </div>
  )
}

function Endpoint({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 rounded-md border bg-panel p-3">
      <span className="text-[11px] text-faint">{label}</span>
      <span className="flex items-center justify-between gap-2">
        <span className="num truncate text-[13px]">{value}</span>
        <CopyButton value={value} label={label} />
      </span>
    </div>
  )
}

function Secret({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 rounded-md border bg-background p-3">
      <span className="text-[11px] text-faint">{label}</span>
      <span className="flex items-center justify-between gap-2">
        <code className="num text-[12.5px] break-all select-all" data-secret>
          {value}
        </code>
        <CopyButton value={value} label={label} />
      </span>
    </div>
  )
}

function CodeBlock({ code }: { code: string }) {
  return (
    <div className="relative rounded-md border bg-background">
      <pre className="num overflow-x-auto p-3 pr-10 text-[12px] leading-[1.6]">{code}</pre>
      <div className="absolute top-2 right-2">
        <CopyButton value={code} label="snippet" />
      </div>
    </div>
  )
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-7 shrink-0 rounded-md text-muted-foreground"
      aria-label={`Copy ${label}`}
      onClick={() => {
        navigator.clipboard.writeText(value).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        })
      }}
    >
      {done ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
    </Button>
  )
}
