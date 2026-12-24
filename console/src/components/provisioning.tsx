// Settings, Provisioning: SCIM's state, the project roles that groups bring, and the groups the identity provider pushed.
import { useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { Plus, Trash2 } from '@/components/icons'
import { DataTable, Empty, Group, Once, Panel, State, Tag } from '@/components/kit'
import { CHANGES, Column, Name, OWNER_ONLY, SaveBar, Section } from '@/components/settings-section'
import { Endpoint } from '@/components/setup'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, useApi } from '@/lib/api'
import { cn } from '@/lib/utils'

/** A role is the id of a built-in one or of one the project made. */
type Grant = { project: string; role: string }
type View = {
  enabled: boolean
  can_edit: boolean
  groups: { id: string; name: string; members: number; grants: Grant[]; from: 'console' | 'settings' | null }[]
  mappings: Record<string, Grant[]>
  settings_mappings: Record<string, Grant[]>
  projects: { id: string; name: string; roles: { id: string; name: string }[] }[]
}
type Row = Grant & { group: string }

const mappingsOf = (rows: Row[]) => {
  const out: Record<string, Grant[]> = {}
  for (const { group, project, role } of rows) if (group.trim() && project) (out[group.trim().toLowerCase()] ??= []).push({ project, role })
  return out
}

export function ProvisioningSettings() {
  const answer = useApi<View>('/v1/server/provisioning')
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<Row[] | null>(null)
  const list = useId()
  const data = answer.data
  const edit = data?.can_edit ?? false
  // The server keeps the names of groups in lower case; here they read as the provider wrote them, where it has.
  const rowsOf = (m: Record<string, Grant[]> = {}): Row[] => Object.entries(m).flatMap(([group, grants]) => grants.map((g) => ({ group: data?.groups.find((x) => x.name.toLowerCase() === group)?.name ?? group, ...g })))
  const rows = draft ?? rowsOf(data?.mappings)
  const fixed = rowsOf(data?.settings_mappings)
  const projectOf = (id: string) => data?.projects.find((p) => p.id === id)
  const rolesOf = (id: string) => projectOf(id)?.roles ?? []
  const says = (g: Grant) => `${rolesOf(g.project).find((r) => r.id === g.role)?.name ?? g.role} in ${projectOf(g.project)?.name ?? g.project}`
  const set = (i: number, patch: Partial<Row>) => setDraft(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  const save = async () => {
    await api('/v1/server/provisioning/mappings', {}, { method: 'PUT', body: { mappings: mappingsOf(rows) } })
    await queryClient.invalidateQueries({ queryKey: ['/v1/server/provisioning'] })
    setDraft(null)
  }
  return (
    <Section
      id="provisioning"
      state={data && <State tone={data.enabled ? 'green' : 'grey'}>{data.enabled ? 'On' : 'Off'}</State>}
      lead={data && !edit ? `Accounts and groups from your identity provider. ${OWNER_ONLY}` : 'Accounts and groups from your identity provider, over SCIM, and the roles its groups bring.'}
    >
      <Column>
        <Once of={[answer]} rows={5}>
          {data && (
            <>
              <Panel title="For your identity provider" bodyClassName="grid gap-3">
                <Endpoint label="SCIM base URL" value={`${location.origin}/v1/scim/v2`} />
                <p className="text-pretty text-muted-foreground">
                  {data.enabled ? 'It makes, switches off and removes accounts here by itself, and sends its groups.' : <>To turn it on, set <code className="font-mono text-sm text-foreground">SCIM_TOKEN</code> on the server to a long random text. Then give your provider that token with this address: it makes, switches off and removes accounts here by itself, and sends its groups.</>}
                </p>
              </Panel>

              <Group
                title="What each group may do"
                note="People have the role for as long as they are in the group: the strongest, where several groups name one project. Whoever was added by hand keeps their place."
                actions={edit && <Button variant="outline" size="sm" onClick={() => setDraft([...rows, { group: '', project: data.projects[0]?.id ?? '', role: 'viewer' }])}><Plus /> Add a group</Button>}
              >
                <datalist id={list}>{data.groups.map((g) => <option key={g.id} value={g.name} />)}</datalist>
                {!edit && rows.map((r) => <p key={`${r.group} ${r.project}`} className="py-3.5 text-muted-foreground"><span className="font-medium text-foreground">{r.group}</span> is {says(r)}</p>)}
                {edit && rows.map((r, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id until saved; the index is their identity while editing.
                  <div key={i} className="flex flex-wrap items-center gap-2 py-3">
                    <Input autoFocus={!r.group} form={CHANGES} value={r.group} list={list} onChange={(e) => set(i, { group: e.target.value })} placeholder="Name of the group" aria-label="Group" className="w-48" />
                    <span className="text-muted-foreground">is</span>
                    <Select value={r.role} onValueChange={(role) => set(i, { role })}>
                      <SelectTrigger className="w-32" aria-label={`Role of ${r.group || 'this group'}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{rolesOf(r.project).map((x) => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}</SelectContent>
                    </Select>
                    <span className="text-muted-foreground">in</span>
                    <Select value={r.project || undefined} onValueChange={(project) => set(i, { project, role: rolesOf(project).some((x) => x.id === r.role) ? r.role : 'viewer' })}>
                      <SelectTrigger className="w-48" aria-label={`Project for ${r.group || 'this group'}`}><SelectValue placeholder="Choose a project" /></SelectTrigger>
                      <SelectContent>{data.projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                    </Select>
                    <Button variant="ghost" size="icon-sm" className="-mr-2 ml-auto text-muted-foreground" onClick={() => setDraft(rows.filter((_, k) => k !== i))} aria-label={`Remove ${r.group || 'this group'}`}><Trash2 /></Button>
                  </div>
                ))}
                {fixed.map((r) => {
                  const replaced = rows.some((x) => x.group.trim().toLowerCase() === r.group.toLowerCase())
                  return (
                    <p key={`${r.group} ${r.project}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3.5 text-muted-foreground">
                      <span className={cn(replaced && 'line-through')}><span className="font-medium text-foreground">{r.group}</span> is {says(r)}</span>
                      <Tag>{replaced ? 'replaced above' : 'from SCIM_GROUPS on the server'}</Tag>
                    </p>
                  )
                })}
                {!rows.length && !fixed.length && <p className="py-4 text-muted-foreground">No group brings a role yet, so people from your provider can sign in and see no project.</p>}
              </Group>
              <SaveBar changed={JSON.stringify(mappingsOf(rows)) !== JSON.stringify(data.mappings)} ready={rows.every((r) => r.group.trim() && r.project)} onUndo={() => setDraft(null)} onSave={save} />

              <Panel title="Groups it has sent">
                <DataTable
                  rows={data.groups}
                  rowKey={(g) => g.id}
                  empty={<Empty slim title="None yet">Send groups from your identity provider, and they appear here with how many people are in them.</Empty>}
                  columns={[
                    { key: 'name', header: 'Group', sort: (g) => g.name, cell: (g) => <Name>{g.name}</Name> },
                    { key: 'members', header: 'People', align: 'right', sort: (g) => g.members, cell: (g) => g.members },
                    { key: 'grants', header: 'Role', cell: (g) => (g.grants.length ? g.grants.map(says).join(', ') : 'nothing here yet') },
                  ]}
                />
              </Panel>
            </>
          )}
        </Once>
      </Column>
    </Section>
  )
}
