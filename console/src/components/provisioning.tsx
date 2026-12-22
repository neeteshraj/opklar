import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import { toast } from 'sonner'
import { Plus, Trash2 } from '@/components/icons'
import { ErrorBox, Loading, Panel } from '@/components/kit'
import { CodeBlock } from '@/components/setup'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, useApi } from '@/lib/api'

/** A built-in role or one the project made: its id. */
type Role = string
type Grant = { project: string; role: Role }
type View = {
  enabled: boolean
  can_edit: boolean
  groups: { id: string; name: string; members: number; grants: Grant[]; from: 'console' | 'settings' | null }[]
  mappings: Record<string, Grant[]>
  settings_mappings: Record<string, Grant[]>
  projects: { id: string; name: string; roles: { id: string; name: string }[] }[]
}
type Row = { group: string; project: string; role: Role }

const rowsOf = (m: Record<string, Grant[]>) => Object.entries(m).flatMap(([group, grants]) => grants.map((g) => ({ group, ...g })))
const mappingsOf = (rows: Row[]) => {
  const out: Record<string, Grant[]> = {}
  for (const r of rows) if (r.group.trim() && r.project) out[r.group.trim().toLowerCase()] = [...(out[r.group.trim().toLowerCase()] ?? []), { project: r.project, role: r.role }]
  return out
}

/** Settings, Provisioning: SCIM's state, the groups the identity provider pushed, and the project roles they grant. */
export function ProvisioningSettings() {
  const { data, error, isLoading } = useApi<View>('/v1/server/provisioning')
  const queryClient = useQueryClient()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [saving, setSaving] = useState(false)
  const list = useId()
  // Names are kept in lower case: shown as the provider pushed them, where it has.
  const named = (rows: Row[]) => rows.map((r) => ({ ...r, group: data?.groups.find((g) => g.name.toLowerCase() === r.group)?.name ?? r.group }))
  useEffect(() => {
    if (data) setRows(named(rowsOf(data.mappings)))
  }, [data])
  if (isLoading || !data || !rows) return <Loading rows={5} />
  const edit = data.can_edit
  const projectName = (id: string) => data.projects.find((p) => p.id === id)?.name ?? id
  const rolesOf = (id: string) => data.projects.find((p) => p.id === id)?.roles ?? []
  const roleName = (project: string, role: string) => rolesOf(project).find((r) => r.id === role)?.name ?? role
  const changed = JSON.stringify(mappingsOf(rows)) !== JSON.stringify(data.mappings)
  const incomplete = rows.some((r) => !r.group.trim() || !r.project)
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  const save = async () => {
    setSaving(true)
    try {
      const next = await api<View>('/v1/server/provisioning/mappings', {}, { method: 'PUT', body: { mappings: mappingsOf(rows) } })
      setRows(named(rowsOf(next.mappings)))
      await queryClient.invalidateQueries({ queryKey: ['/v1/server/provisioning'] })
      toast.success('Group roles saved and applied to everyone in those groups')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="grid gap-3">
      <ErrorBox error={error} />
      {!edit && <p className="rounded-md border bg-card px-3 py-2 text-[12.5px] text-muted-foreground">Provisioning reaches every project on this server, so only its owner (the first account) can change it.</p>}
      <Panel title="SCIM" bodyClassName="grid gap-2 p-4 text-[12.5px]">
        {data.enabled ? (
          <p className="text-muted-foreground">
            <span className="font-medium text-ok">On.</span> Your identity provider creates, deactivates and removes accounts, and pushes groups. Its SCIM base URL:
          </p>
        ) : (
          <p className="text-muted-foreground">
            <span className="font-medium text-foreground">Off.</span> Set <span className="num">SCIM_TOKEN</span> on the server to a long random string, then give your identity provider this base URL and that token:
          </p>
        )}
        <CodeBlock code={`${location.origin}/v1/scim/v2`} />
      </Panel>

      <Panel title="Groups from your identity provider" bodyClassName="p-0">
        {data.groups.length ? (
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="border-b text-left text-[11.5px] text-muted-foreground">
                <th className="px-4 py-2 font-normal">Group</th>
                <th className="px-4 py-2 text-right font-normal">People</th>
                <th className="px-4 py-2 font-normal">Grants</th>
              </tr>
            </thead>
            <tbody>
              {data.groups.map((g) => (
                <tr key={g.id} className="border-b last:border-0">
                  <td className="px-4 py-2 font-medium">{g.name}</td>
                  <td className="num px-4 py-2 text-right">{g.members}</td>
                  <td className="px-4 py-2">
                    {g.grants.length ? (
                      <span className="flex flex-wrap items-center gap-1.5">
                        {g.grants.map((x) => (
                          <span key={x.project} className="rounded-[3px] bg-secondary px-1.5 py-0.5 text-[11.5px]">
                            {projectName(x.project)} · {roleName(x.project, x.role)}
                          </span>
                        ))}
                        <span className="text-[11px] text-faint">{g.from === 'console' ? 'set here' : 'from SCIM_GROUPS'}</span>
                      </span>
                    ) : (
                      <span className="text-faint">Nothing: no role is mapped to this group</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="px-4 py-3 text-[12.5px] text-muted-foreground">No groups yet. Push groups from your identity provider, and they appear here with the people in them.</p>
        )}
      </Panel>

      <Panel title="Group roles" bodyClassName="grid gap-3 p-4">
        <p className="max-w-3xl text-[12.5px] text-muted-foreground">
          People in a group get its role in the project, the strongest when several of their groups name the same project, kept current as they join and leave. Group sync takes people out of a project only if it put them there; someone added by hand keeps their place. A row here replaces any <span className="num">SCIM_GROUPS</span> mapping for the same group.
        </p>
        <datalist id={list}>
          {data.groups.map((g) => (
            <option key={g.id} value={g.name} />
          ))}
        </datalist>
        {rows.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id until saved; the index is their identity while editing.
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Input value={r.group} list={list} disabled={!edit} onChange={(e) => set(i, { group: e.target.value })} placeholder="Group name" aria-label="Group" className="h-8 w-60 text-[12.5px]" />
            <span className="text-[12px] text-faint">gets</span>
            <Select value={r.role} disabled={!edit} onValueChange={(role) => set(i, { role })}>
              <SelectTrigger size="sm" className="h-8 w-36 text-[12.5px]" aria-label="Role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {rolesOf(r.project).map((x) => (
                  <SelectItem key={x.id} value={x.id} className="text-[12.5px]">{x.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-[12px] text-faint">in</span>
            <Select value={r.project || undefined} disabled={!edit} onValueChange={(project) => set(i, { project, role: rolesOf(project).some((x) => x.id === r.role) ? r.role : 'viewer' })}>
              <SelectTrigger size="sm" className="h-8 w-56 text-[12.5px]" aria-label="Project">
                <SelectValue placeholder="Choose a project" />
              </SelectTrigger>
              <SelectContent>
                {data.projects.map((p) => (
                  <SelectItem key={p.id} value={p.id} className="text-[12.5px]">{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {edit && (
              <Button variant="ghost" size="sm" className="h-8 text-muted-foreground hover:text-error" onClick={() => setRows(rows.filter((_, k) => k !== i))} aria-label="Remove this mapping">
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </div>
        ))}
        {Object.keys(data.settings_mappings).length > 0 && (
          <div className="grid gap-1 rounded-md border bg-card px-3 py-2 text-[12px] text-muted-foreground">
            <span>From SCIM_GROUPS on the server:</span>
            {named(rowsOf(data.settings_mappings)).map((r) => (
              <span key={`${r.group}/${r.project}`} className={r.group.toLowerCase() in data.mappings ? 'line-through' : undefined}>
                {r.group} gets {roleName(r.project, r.role)} in {projectName(r.project)}
              </span>
            ))}
          </div>
        )}
        {edit && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="h-8 text-[12.5px]" onClick={() => setRows([...rows, { group: '', project: data.projects[0]?.id ?? '', role: 'viewer' }])}>
              <Plus className="size-3.5" /> Add a group role
            </Button>
            <Button size="sm" className="h-8 text-[12.5px]" disabled={!changed || incomplete || saving} onClick={save}>
              {saving ? 'Saving…' : 'Save and apply'}
            </Button>
            {changed && <span className="text-[12px] text-muted-foreground">Applies to everyone in those groups at once.</span>}
          </div>
        )}
      </Panel>
    </div>
  )
}
