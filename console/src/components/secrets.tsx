import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { KeyRound, Trash2 } from '@/components/icons'
import { Empty, ErrorBox, Loading, Panel } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'
import { ago } from '@/lib/format'

type Secret = { name: string; updated_at: string; updated_by: string }

/** The project's secrets: names listed, values written once and never shown again. */
export function SecretsSettings({ editable }: { editable: boolean }) {
  const { data, error, isLoading } = useApi<{ enabled: boolean; secrets: Secret[] }>('/v1/secrets')
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [replacing, setReplacing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (isLoading || !data) return isLoading ? <Loading rows={3} /> : <ErrorBox error={error} />
  const validName = /^[A-Za-z_]\w{0,40}$/.test(name)
  const save = async (n: string, v: string, done: () => void) => {
    setBusy(true)
    try {
      await api(`/v1/secrets/${encodeURIComponent(n)}`, {}, { method: 'PUT', body: { value: v } })
      await queryClient.invalidateQueries({ queryKey: ['/v1/secrets'] })
      done()
      toast.success(`Saved ${n}: use it as {{secret.${n}}}`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const remove = async (n: string) => {
    if (!confirm(`Delete ${n}? Checks that use it will fail until it is set again.`)) return
    try {
      await api(`/v1/secrets/${encodeURIComponent(n)}`, {}, { method: 'DELETE' })
      await queryClient.invalidateQueries({ queryKey: ['/v1/secrets'] })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  return (
    <div className="grid gap-3">
      <ErrorBox error={error} />
      {!data.enabled && (
        <p className="rounded-md border bg-card px-3 py-2 text-[12.5px] text-muted-foreground">
          Secrets are off on this server: set <span className="num">SECRETS_KEY</span> (for example from <span className="num">openssl rand -base64 32</span>) and restart the query API.
        </p>
      )}
      <Panel title="Secrets" bodyClassName="p-0">
        {data.secrets.length ? (
          <ul className="divide-y">
            {data.secrets.map((s) => (
              <li key={s.name} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[12.5px]">
                <span className="num font-medium">{`{{secret.${s.name}}}`}</span>
                <span className="text-muted-foreground">set by {s.updated_by} {ago(s.updated_at)}</span>
                {editable && (
                  <span className="ml-auto flex items-center gap-2">
                    {replacing === s.name ? (
                      <ReplaceValue busy={busy} onCancel={() => setReplacing(null)} onSave={(v) => save(s.name, v, () => setReplacing(null))} />
                    ) : (
                      <Button variant="outline" size="sm" className="h-7 text-[12px]" disabled={!data.enabled} onClick={() => setReplacing(s.name)}>
                        Replace the value
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-muted-foreground hover:text-error" onClick={() => remove(s.name)} aria-label={`Delete ${s.name}`}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <Empty icon={<KeyRound className="size-5" />} title="No secrets yet">
            API keys and passwords for uptime checks&apos; API steps: kept encrypted, used as {'{{secret.name}}'}, never shown again.
          </Empty>
        )}
      </Panel>
      {editable && data.enabled && (
        <Panel title="Add a secret" bodyClassName="grid gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value.trim())} placeholder="stripe_key" aria-label="Name" className="num h-8 w-56 text-[12.5px]" maxLength={41} />
            <Input type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} placeholder="The value" aria-label="Value" className="h-8 min-w-0 flex-1 text-[12.5px]" maxLength={8000} />
            <Button size="sm" className="h-8 text-[12.5px]" disabled={!validName || !value || busy} onClick={() => save(name, value, () => {
                setName('')
                setValue('')
              })}>
              Save
            </Button>
          </div>
          <span className="text-[11.5px] text-faint">
            Letters, digits and _, starting with a letter. Saving a name that exists replaces its value. Values are sealed with the server&apos;s key, sent only to the checks that use them, and kept out of what they report.
          </span>
        </Panel>
      )}
    </div>
  )
}

function ReplaceValue({ busy, onSave, onCancel }: { busy: boolean; onSave: (v: string) => void; onCancel: () => void }) {
  const [v, setV] = useState('')
  return (
    <>
      <Input type="password" autoComplete="off" value={v} onChange={(e) => setV(e.target.value)} placeholder="The new value" aria-label="New value" className="h-7 w-64 text-[12px]" autoFocus />
      <Button size="sm" className="h-7 text-[12px]" disabled={!v || busy} onClick={() => onSave(v)}>Save</Button>
      <Button variant="ghost" size="sm" className="h-7 text-[12px]" onClick={onCancel}>Cancel</Button>
    </>
  )
}
