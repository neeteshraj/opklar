// Settings: who you are and how you sign in (Account), and the projects you are in (Your projects).
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { FolderKanban, Plus } from '@/components/icons'
import { DataTable, Empty, Field, Group, GroupRow, Once, State, Tag } from '@/components/kit'
import { CHANGES, Column, Name, ONE_LINE, ROW_END, SaveBar, Section } from '@/components/settings-section'
import { useLeave, useRoles } from '@/components/settings-team'
import { TwoFactor } from '@/components/two-factor'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, ApiError, useApi } from '@/lib/api'
import { ago, dateOf } from '@/lib/format'
import { type Project, setProject, useCurrentProject, type User } from '@/lib/session'
import { device } from '@/lib/settings'

type Session = { id: string; created_at: string; last_seen: string; user_agent: string; current: boolean }

export function Account({ user }: { user: User }) {
  const required = useQuery({ queryKey: ['auth-config'], queryFn: () => api<{ require_2fa?: boolean }>('/v1/auth/config') }).data?.require_2fa
  const queryClient = useQueryClient()
  const [changes, setChanges] = useState<{ name?: string; title?: string }>({})
  const { name, title } = { name: user.name, title: user.title ?? '', ...changes }
  const [busy, setBusy] = useState(false)
  const [password, setPassword] = useState(false)
  const sessions = useApi<{ sessions: Session[] }>('/v1/auth/me/sessions')
  const open = sessions.data?.sessions ?? []
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['account'] })
  const failed = (e: Error) => toast.error(e.message)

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
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not use that picture')
    }
    setBusy(false)
  }

  return (
    <Section id="account" state={sessions.data && `Signed in on ${open.length} ${open.length === 1 ? 'device' : 'devices'}`} lead="You, as everyone in your projects sees you, and how you sign in.">
      <Column>
        <Group>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
            <Avatar user={user} className="size-14 text-2xl" />
            <div className="min-w-0 flex-1 basis-48">
              <div className="truncate text-lg font-semibold">{user.name}</div>
              <div className="truncate text-muted-foreground">{user.email}</div>
              {!user.verified && <State tone="amber" className="text-muted-foreground">Not confirmed yet: open the link in the email you got</State>}
            </div>
            <div className="flex items-center gap-1">
              {user.avatar && <Button variant="ghost" size="sm" disabled={busy} onClick={() => api('/v1/auth/me/avatar', {}, { method: 'DELETE' }).then(refresh, failed)}>Remove</Button>}
              <Button asChild variant="outline" size="sm" className={busy ? 'pointer-events-none opacity-45' : 'has-focus-visible:outline-2 has-focus-visible:outline-offset-2'}>
                <label>
                  {user.avatar ? 'Change picture' : 'Add a picture'}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
                </label>
              </Button>
            </div>
          </div>
          <GroupRow label="Name"><Input form={CHANGES} value={name} onChange={(e) => setChanges({ ...changes, name: e.target.value })} maxLength={80} aria-label="Name" className="w-64" /></GroupRow>
          <GroupRow label="Title" hint="What you do, beside your name"><Input form={CHANGES} value={title} onChange={(e) => setChanges({ ...changes, title: e.target.value })} maxLength={80} placeholder="Platform engineer" aria-label="Title" className="w-64" /></GroupRow>
          <GroupRow label="Password" hint="A new one signs out your other devices"><Button variant="outline" size="sm" onClick={() => setPassword(true)}>Change password</Button></GroupRow>
        </Group>

        <TwoFactor required={!!required} />

        <Group
          title="Where you are signed in"
          actions={open.length > 1 && (
            <Button variant="outline" size="sm" onClick={() => api<{ ended: number }>('/v1/auth/me/sessions', {}, { method: 'DELETE' }).then(({ ended }) => (toast.success(`Signed out on ${ended} other ${ended === 1 ? 'device' : 'devices'}`), sessions.refetch()), failed)}>Sign out everywhere else</Button>
          )}
        >
          <Once of={[sessions]} rows={2}>
            {open.map((s) => (
              <GroupRow key={s.id} className={ONE_LINE} label={device(s.user_agent)} hint={`Signed in ${ago(s.created_at)}${s.current ? '' : `, last used ${ago(s.last_seen)}`}`}>
                {s.current ? <Tag>this device</Tag> : <Button variant="ghost" size="sm" className="-mr-3.5" aria-label={`Sign out ${device(s.user_agent)}`} onClick={() => api(`/v1/auth/me/sessions/${s.id}`, {}, { method: 'DELETE' }).then(() => sessions.refetch(), failed)}>Sign out</Button>}
              </GroupRow>
            ))}
          </Once>
        </Group>

        <SaveBar
          changed={name.trim() !== user.name || title.trim() !== (user.title ?? '')}
          ready={!!name.trim()}
          onUndo={() => setChanges({})}
          onSave={async () => {
            await api('/v1/auth/me/profile', {}, { method: 'PUT', body: { name: name.trim(), title: title.trim() } })
            await refresh()
            setChanges({})
          }}
        />
      </Column>
      {password && <PasswordDialog onChanged={() => sessions.refetch()} onClose={() => setPassword(false)} />}
    </Section>
  )
}

function PasswordDialog({ onChanged, onClose }: { onChanged: () => void; onClose: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    try {
      await api('/v1/auth/password', {}, { method: 'PUT', body: { current, next } })
      toast.success('Password changed, and your other devices signed out')
      onChanged()
      onClose()
    } catch (err) {
      setError(err as ApiError)
    }
  }
  const wrong = error?.status === 403
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>Change your password</DialogTitle>
            <DialogDescription>You stay signed in here. Your other devices are signed out.</DialogDescription>
          </DialogHeader>
          <Field label="Your password now" error={wrong && 'This is not your password'}><Input autoFocus type="password" autoComplete="current-password" value={current} onChange={(e) => (setCurrent(e.target.value), setError(null))} aria-label="Your password now" aria-invalid={wrong} /></Field>
          <Field label="New password" hint="12 characters or more" error={error && !wrong && error.message}><Input type="password" autoComplete="new-password" minLength={12} value={next} onChange={(e) => (setNext(e.target.value), setError(null))} aria-label="New password" aria-invalid={!!error && !wrong} /></Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!current || next.length < 12}>Change password</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** The projects one is in: to go on with another, to leave one, to make one. */
export function Projects({ projects }: { projects: Project[] }) {
  const current = useCurrentProject()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const leave = useLeave()
  const [adding, setAdding] = useState(false)
  // Every cached answer belongs to the project one comes from.
  const enter = (id: string) => {
    setProject(id)
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'account' })
  }
  return (
    <Section
      id="projects"
      state={projects.length > 0 && `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`}
      actions={<Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus /> New project</Button>}
      lead="Each project keeps its data, dashboards, alerts, keys and people apart from the others."
    >
      <DataTable
        rows={projects}
        rowKey={(p) => p.id}
        empty={<Empty icon={<FolderKanban />} title="You are in no project">Make one here, or ask a colleague to invite you to theirs.</Empty>}
        columns={[
          { key: 'name', header: 'Project', sort: (p) => p.name, cell: (p) => <span className="flex items-center gap-2"><Name>{p.name}</Name>{p.id === current?.id && <Tag>you are here</Tag>}</span> },
          { key: 'role', header: 'You are', cell: (p) => <RoleIn project={p} /> },
          { key: 'at', header: 'Made', sort: (p) => p.created_at, cell: (p) => dateOf(p.created_at) },
          {
            key: 'go',
            header: '',
            align: 'right',
            cell: (p) => (
              <span className="inline-flex gap-4">
                {p.id !== current?.id && <Button variant="ghost" size="sm" className={ROW_END} aria-label={`Open ${p.name}`} onClick={() => (enter(p.id), navigate({ to: '/overview' }))}>Open</Button>}
                {p.kind !== 'self' && <Button variant="ghost" size="sm" className={ROW_END} aria-label={`Leave ${p.name}`} onClick={() => leave(p)}>Leave</Button>}
              </span>
            ),
          },
        ]}
      />
      {adding && (
        <ProjectDialog
          onClose={() => setAdding(false)}
          onMade={async (p) => {
            await queryClient.invalidateQueries({ queryKey: ['account'] })
            enter(p.id)
            navigate({ to: '/settings', search: { section: 'keys' } })
            toast.success(`You are in ${p.name} now. Make its first key here.`)
          }}
        />
      )}
    </Section>
  )
}

/** One's role in a project, by name: the built-in ones are known, one the project made is asked for. */
function RoleIn({ project }: { project: Project }) {
  const own = project.role?.startsWith('r_') ?? false
  const roles = useRoles(project, own)
  if (own) return roles.data?.roles.find((r) => r.id === project.role)?.name
  return project.role && project.role[0]!.toUpperCase() + project.role.slice(1)
}

function ProjectDialog({ onMade, onClose }: { onMade: (p: { id: string; name: string }) => void; onClose: () => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    try {
      const made = await api<{ id: string }>('/v1/projects', {}, { method: 'POST', body: { name: name.trim() } })
      onClose()
      onMade({ id: made.id, name: name.trim() })
    } catch (err) {
      setError((err as Error).message)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>Create a project</DialogTitle>
            <DialogDescription>It starts empty, with you as its admin. The console goes on in it.</DialogDescription>
          </DialogHeader>
          <Field label="Name" error={error}><Input autoFocus required maxLength={100} value={name} onChange={(e) => (setName(e.target.value), setError(''))} placeholder="Staging" aria-label="Name" aria-invalid={!!error} /></Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!name.trim()}>Create project</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
