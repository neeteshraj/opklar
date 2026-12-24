// Settings: who is in the project (Members), and what each of them may change (Roles and access).
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { confirmed } from '@/components/confirm'
import { Check, Plus, Trash2 } from '@/components/icons'
import { DataTable, Field, Once, Panel, Tag } from '@/components/kit'
import { Name, ROW_END, Section } from '@/components/settings-section'
import { Secret } from '@/components/setup'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, queryKeyOf, useApi } from '@/lib/api'
import { ago, dateOf } from '@/lib/format'
import { type Project, type Role, type Scope, setProject, useAccount, useCan } from '@/lib/session'

export type Member = { id: string; email: string; name: string; title?: string; avatar?: string; role: Role; deactivated?: boolean }
type Invite = { id: string; email: string; role: Role; created_at: string; expires_at: string }
type RoleDef = { id: string; name: string; description: string; scopes: Scope[]; builtin?: boolean; members: number }
type RolesInfo = { roles: RoleDef[]; scopes: { id: Scope; description: string }[] }

export const useMembers = (project: Project, on = true) => useApi<{ members: Member[] }>(on ? `/v1/projects/${project.id}/members` : null)
export const useRoles = (project: Project, on = true) => useApi<RolesInfo>(on ? `/v1/projects/${project.id}/roles` : null)

/** Asks, then takes you out of a project. The console goes on with another of yours. */
export function useLeave() {
  const me = useAccount().data?.user.id
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return async (project: Project) => {
    if (!(await confirmed({ title: `Leave ${project.name}?`, body: 'You lose access at once. Someone who is in it can invite you back.', action: 'Leave' }))) return
    try {
      await api(`/v1/projects/${project.id}/members/${me}`, {}, { method: 'DELETE' })
      setProject(null)
      await queryClient.invalidateQueries({ queryKey: ['account'] })
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'account' })
      navigate({ to: '/settings', search: { section: 'projects' } })
      toast.success(`You left ${project.name}`)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
}

function RoleSelect({ roles, value, onChange, label, className = 'w-32' }: { roles: RoleDef[]; value: Role; onChange: (role: Role) => void; label: string; className?: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={className} aria-label={label}>
        <SelectValue>{roles.find((r) => r.id === value)?.name ?? value}</SelectValue>
      </SelectTrigger>
      <SelectContent className="max-w-80">
        {roles.map((r) => (
          <SelectItem key={r.id} value={r.id}>
            <span className="block font-medium">{r.name}</span>
            {r.description && <span className="block text-pretty text-muted-foreground">{r.description}</span>}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Who sees this project, what each may do, and who was invited and has not come yet. */
export function Members({ project }: { project: Project }) {
  const me = useAccount().data?.user.id
  const admin = useCan('members:manage')
  const queryClient = useQueryClient()
  const leave = useLeave()
  const path = `/v1/projects/${project.id}`
  const members = useMembers(project)
  const invites = useApi<{ invites: Invite[] }>(`${path}/invites`)
  const roles = useRoles(project)
  const [inviting, setInviting] = useState(false)
  const people = members.data?.members ?? []
  const pending = invites.data?.invites ?? []
  const roleName = (id: Role) => roles.data?.roles.find((r) => r.id === id)?.name ?? id
  // How many have each role changes with them.
  const refresh = () => Promise.all([`${path}/members`, `${path}/invites`, `${path}/roles`].map((p) => queryClient.invalidateQueries({ queryKey: [p] })))
  const failed = (e: Error) => toast.error(e.message)

  const changeRole = async (m: Member, role: Role) => {
    queryClient.setQueryData<{ members: Member[] }>(queryKeyOf(`${path}/members`), (d) => d && { members: d.members.map((x) => (x.id === m.id ? { ...x, role } : x)) })
    await api(`${path}/members/${m.id}`, {}, { method: 'PUT', body: { role } }).catch(failed)
    refresh()
    if (m.id === me) queryClient.invalidateQueries({ queryKey: ['account'] })
  }
  const remove = async (m: Member) => {
    if (!(await confirmed({ title: `Remove ${m.name}?`, body: 'They lose access to this project at once. Their own projects stay as they are.', action: 'Remove' }))) return
    await api(`${path}/members/${m.id}`, {}, { method: 'DELETE' }).catch(failed)
    refresh()
  }

  return (
    <Section
      id="members"
      state={members.data && `${people.length} ${people.length === 1 ? 'person' : 'people'}${pending.length ? `, ${pending.length} invited` : ''}`}
      actions={admin && <Button size="sm" variant="outline" onClick={() => setInviting(true)}><Plus /> Invite someone</Button>}
      lead={`Everyone here sees all the data of ${project.name}. ${admin ? 'Their role says what else they may do.' : 'An admin can invite others and change roles.'}`}
    >
      <Once of={[members, roles]} rows={3}>
        <DataTable
          rows={people}
          rowKey={(m) => m.id}
          columns={[
            {
              key: 'name',
              header: 'Person',
              sort: (m) => m.name,
              cell: (m) => (
                <span className="flex items-center gap-3 py-2">
                  <Avatar user={m} className="size-8" />
                  <span className="grid">
                    <span className="flex items-center gap-2">
                      <Name>{m.name}</Name>
                      {m.id === me && <Tag>you</Tag>}
                      {m.deactivated && <span title="By your identity provider: they cannot sign in"><Tag>switched off</Tag></span>}
                    </span>
                    <Name className="font-normal text-muted-foreground">{m.email}</Name>
                  </span>
                </span>
              ),
            },
            { key: 'role', header: 'Role', sort: (m) => roleName(m.role), cell: (m) => (admin ? <RoleSelect roles={roles.data!.roles} value={m.role} onChange={(r) => changeRole(m, r)} label={`Role of ${m.name}`} /> : <Name className="max-w-[24ch]">{roleName(m.role)}</Name>) },
            { key: 'title', header: 'Title', sort: (m) => m.title ?? '', cell: (m) => <Name>{m.title}</Name> },
            {
              key: 'go',
              header: '',
              align: 'right',
              cell: (m) =>
                m.id === me ? <Button variant="ghost" size="sm" className={ROW_END} onClick={() => leave(project)}>Leave</Button> : admin && <Button variant="ghost" size="sm" className={ROW_END} aria-label={`Remove ${m.name}`} onClick={() => remove(m)}>Remove</Button>,
            },
          ]}
        />
      </Once>
      {(pending.length > 0 || invites.error) && (
        <Panel title="Invited, not here yet">
          <Once of={[invites]}>
            <DataTable
              rows={pending}
              rowKey={(i) => i.id}
              columns={[
                { key: 'email', header: 'Email', sort: (i) => i.email, cell: (i) => <Name>{i.email}</Name> },
                { key: 'role', header: 'Comes as', sort: (i) => roleName(i.role), cell: (i) => <Name className="max-w-[24ch]">{roleName(i.role)}</Name> },
                { key: 'at', header: 'Invited', sort: (i) => i.created_at, cell: (i) => ago(i.created_at) },
                { key: 'until', header: 'The link works until', sort: (i) => i.expires_at, cell: (i) => dateOf(i.expires_at) },
                { key: 'go', header: '', align: 'right', cell: (i) => admin && <Button variant="ghost" size="sm" className={ROW_END} aria-label={`Revoke the invitation of ${i.email}`} onClick={() => api(`${path}/invites/${i.id}`, {}, { method: 'DELETE' }).catch(failed).then(refresh)}>Revoke</Button> },
              ]}
            />
          </Once>
        </Panel>
      )}
      {inviting && roles.data && <InviteDialog path={path} project={project} roles={roles.data.roles} onInvited={refresh} onClose={() => setInviting(false)} />}
    </Section>
  )
}

/** Asks whom to invite and as what; then shows the link that lets them in, which exists only this once. */
function InviteDialog({ path, project, roles, onInvited, onClose }: { path: string; project: Project; roles: RoleDef[]; onInvited: () => void; onClose: () => void }) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('editor')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ email: string; url: string; emailed: boolean } | null>(null)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const made = await api<Invite & { invite: string; emailed: boolean }>(`${path}/invites`, {}, { method: 'POST', body: { email, role } })
      setSent({ email: made.email, url: `${location.origin}/console/#invite=${made.invite}`, emailed: made.emailed })
      onInvited()
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* A click beside it must not take the link away before it is copied. */}
      <DialogContent className="sm:max-w-lg" onInteractOutside={(e) => sent && e.preventDefault()}>
        {sent ? (
          <>
            <DialogHeader>
              <DialogTitle className="[overflow-wrap:anywhere]">{sent.emailed ? `${sent.email} has an email` : `Send this link to ${sent.email}`}</DialogTitle>
              <DialogDescription>{sent.emailed && 'If it does not arrive, send them this link yourself. '}It works once, for that address only, for 7 days. It is not shown again.</DialogDescription>
            </DialogHeader>
            <Secret label="Invitation link" value={sent.url} />
            <DialogFooter><Button onClick={onClose}>Done</Button></DialogFooter>
          </>
        ) : (
          <form onSubmit={submit} className="grid gap-5">
            <DialogHeader>
              <DialogTitle>Invite someone to {project.name}</DialogTitle>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
              <Field label="Email" error={error}>
                <Input autoFocus type="email" required value={email} onChange={(e) => (setEmail(e.target.value), setError(''))} placeholder="teammate@company.com" aria-label="Email" aria-invalid={!!error} />
              </Field>
              <Field label="Role"><RoleSelect roles={roles} value={role} onChange={setRole} label="Role" className="w-full" /></Field>
              <p className="text-sm text-muted-foreground sm:col-span-2">{roles.find((r) => r.id === role)?.description}</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
              <Button type="submit" disabled={!email || busy}>Invite</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

// The scopes about the project itself; all others are about working with its data.
const RUNNING: Scope[] = ['keys:manage', 'members:manage', 'roles:manage', 'project:manage', 'audit:read', 'people:erase']

/** Each role of the project against everything one can be allowed, ticked in place by those who may. */
export function Roles({ project }: { project: Project }) {
  const editable = useCan('roles:manage')
  const queryClient = useQueryClient()
  const path = `/v1/projects/${project.id}/roles`
  const info = useRoles(project)
  const [adding, setAdding] = useState(false)
  const roles = info.data?.roles ?? []
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: [path] }), queryClient.invalidateQueries({ queryKey: ['account'] })])

  // Ticks show at once and are saved one after the other. What the server has is read again after the last, so none flickers back.
  const save = useMutation({
    mutationKey: ['roles'],
    scope: { id: 'roles' },
    mutationFn: ({ id, name, description, scopes }: RoleDef) => api(`${path}/${id}`, {}, { method: 'PUT', body: { name, description, scopes } }),
    onError: (e) => toast.error(e.message),
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: ['roles'] }) === 1) refresh()
    },
  })
  const tick = async (role: RoleDef, scope: Scope, on: boolean) => {
    const next = { ...role, scopes: on ? [...role.scopes, scope] : role.scopes.filter((s) => s !== scope) }
    await queryClient.cancelQueries({ queryKey: [path] })
    queryClient.setQueryData<RolesInfo>(queryKeyOf(path), (d) => d && { ...d, roles: d.roles.map((r) => (r.id === role.id ? next : r)) })
    save.mutate(next)
  }
  const remove = async (role: RoleDef) => {
    if (!(await confirmed({ title: `Delete the role ${role.name}?`, body: 'Whoever has it needs another one first. People invited with it come as viewers.', action: 'Delete' }))) return
    await api(`${path}/${role.id}`, {}, { method: 'DELETE' }).catch((e: Error) => toast.error(e.message))
    refresh()
  }

  const scopes = info.data?.scopes ?? []
  const parts = [
    { title: 'Working with the data', scopes: scopes.filter((s) => !RUNNING.includes(s.id)) },
    { title: 'Running the project', scopes: scopes.filter((s) => RUNNING.includes(s.id)) },
  ]
  return (
    <Section
      id="roles"
      state={info.data && `${roles.length} roles`}
      actions={editable && <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus /> New role</Button>}
      lead={`Every role sees all the data. This is what else each may do; ${editable ? 'Admin always may do all of it.' : 'an admin can change that.'}`}
    >
      <Once of={[info]} rows={12}>
        <div className="scrollbar-thin -mx-3 overflow-x-auto">
          {/* The names of the rights stay in sight while the roles move past under them, the lines between the rows over both. */}
          <table className="cells [&_tr::after]:z-2">
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 z-1 w-full min-w-48 bg-background sm:min-w-60"><span className="sr-only">What one may do</span></th>
                {roles.map((role) => (
                  <th key={role.id} scope="col" className="min-w-28 px-6 pt-1.5 pb-2.5 text-center align-bottom" title={role.description}>
                    <span className="relative mx-auto block w-fit text-base font-semibold text-foreground">
                      <Name className="max-w-[18ch]">{role.name}</Name>
                      {editable && !role.builtin && <Button variant="ghost" size="icon-xs" className="absolute -top-0.5 left-full ml-0.5 text-muted-foreground -outline-offset-2" aria-label={`Delete the role ${role.name}`} onClick={() => remove(role)}><Trash2 /></Button>}
                    </span>
                    {role.members === 0 ? 'nobody' : role.members === 1 ? '1 person' : `${role.members} people`}
                  </th>
                ))}
              </tr>
            </thead>
            {parts.map((part) => (
              <tbody key={part.title}>
                <tr><th scope="rowgroup" colSpan={roles.length + 1} className="h-12! pt-4 text-foreground"><span className="sticky left-3 font-semibold">{part.title}</span></th></tr>
                {part.scopes.map((scope) => (
                  <tr key={scope.id}>
                    <td className="sticky left-0 z-1 bg-background py-2 font-normal! text-pretty" title={scope.id}>{scope.description}</td>
                    {roles.map((role) => {
                      const on = role.scopes.includes(scope.id)
                      return (
                        <td key={role.id}>
                          <span className="flex justify-center">
                            {editable && role.id !== 'admin' ? (
                              <Checkbox checked={on} onCheckedChange={(v) => tick(role, scope.id, v === true)} aria-label={`${role.name}: ${scope.description}`} />
                            ) : on ? (
                              <><Check className="text-foreground" /><span className="sr-only">yes</span></>
                            ) : (
                              <span className="sr-only">no</span>
                            )}
                          </span>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </Once>
      {adding && <RoleDialog path={path} onMade={refresh} onClose={() => setAdding(false)} />}
    </Section>
  )
}

function RoleDialog({ path, onMade, onClose }: { path: string; onMade: () => void; onClose: () => void }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    try {
      await api(path, {}, { method: 'POST', body: { name: name.trim(), description: description.trim(), scopes: [] } })
      toast.success(`${name.trim()} is there: tick what it may do`)
      onMade()
      onClose()
    } catch (err) {
      setError((err as Error).message)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>Add a role</DialogTitle>
            <DialogDescription>It sees all the data and changes nothing, until you tick what else it may do.</DialogDescription>
          </DialogHeader>
          <Field label="Name" error={error}><Input autoFocus required maxLength={100} value={name} onChange={(e) => (setName(e.target.value), setError(''))} placeholder="Analyst" aria-label="Name" aria-invalid={!!error} /></Field>
          <Field label="What it is for" hint="Shown to whoever gives it to someone. You can leave it empty."><Input maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Builds dashboards, leaves alerts alone" aria-label="What it is for" /></Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!name.trim()}>Add role</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
