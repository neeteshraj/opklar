// Settings, Secrets: passwords and keys that uptime checks send. Names are listed; a value is written once and never shown again.
import { useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { confirmed } from '@/components/confirm'
import { KeyRound, Plus, Trash2 } from '@/components/icons'
import { CopyButton, DataTable, Empty, Field, Once } from '@/components/kit'
import { Name, Section } from '@/components/settings-section'
import { CodeBlock } from '@/components/setup'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'
import { ago } from '@/lib/format'

type Secret = { name: string; updated_at: string; updated_by: string }
const usage = (name: string) => `{{secret.${name}}}`

export function SecretsSettings({ editable }: { editable: boolean }) {
  const answer = useApi<{ enabled: boolean; secrets: Secret[] }>('/v1/secrets')
  const queryClient = useQueryClient()
  // The secret one sets: '' for a new one, its name to replace its value.
  const [setting, setSetting] = useState<string | null>(null)
  const { enabled = false, secrets = [] } = answer.data ?? {}
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['/v1/secrets'] })
  const remove = async (name: string) => {
    if (!(await confirmed({ title: `Delete ${name}?`, body: 'Checks that use it fail until it is set again.', action: 'Delete' }))) return
    await api(`/v1/secrets/${encodeURIComponent(name)}`, {}, { method: 'DELETE' }).catch((e: Error) => toast.error(e.message))
    refresh()
  }
  return (
    <Section
      id="secrets"
      state={answer.data && (!enabled ? 'Off on this server' : secrets.length ? `${secrets.length} ${secrets.length === 1 ? 'secret' : 'secrets'}` : undefined)}
      actions={editable && enabled && <Button size="sm" variant="outline" onClick={() => setSetting('')}><Plus /> New secret</Button>}
      lead="Passwords and keys that uptime checks send. They are kept encrypted, and never shown again."
    >
      <Once of={[answer]} rows={3}>
        {!enabled && (
          <Empty icon={<KeyRound />} title="Secrets are off on this server">
            Whoever runs it sets <code className="font-mono text-sm text-foreground">SECRETS_KEY</code> to a random value, such as this one makes, and restarts the query API.
            <div className="pt-4 text-left"><CodeBlock code="openssl rand -base64 32" /></div>
          </Empty>
        )}
        {(enabled || secrets.length > 0) && (
          <DataTable
            rows={secrets}
            rowKey={(s) => s.name}
            empty={<Empty icon={<KeyRound />} title="No secrets yet">{editable ? 'Save a password or key here, and an uptime check can send it without anyone reading it.' : 'It takes the right to change alerts to save one.'}</Empty>}
            columns={[
              { key: 'name', header: 'Name', sort: (s) => s.name, cell: (s) => s.name },
              { key: 'use', header: 'In a check, write', cell: (s) => <span className="flex items-center gap-1"><code className="font-mono text-xs">{usage(s.name)}</code><CopyButton value={usage(s.name)} label={usage(s.name)} /></span> },
              { key: 'by', header: 'Saved by', sort: (s) => s.updated_by, cell: (s) => <Name className="max-w-[28ch]">{s.updated_by}</Name> },
              { key: 'at', header: 'Saved', sort: (s) => s.updated_at, cell: (s) => ago(s.updated_at) },
              {
                key: 'go',
                header: '',
                align: 'right',
                cell: (s) =>
                  editable && (
                    <span className="-mr-2 inline-flex items-center gap-1">
                      <Button variant="ghost" size="sm" disabled={!enabled} aria-label={`Replace the value of ${s.name}`} onClick={() => setSetting(s.name)}>Replace</Button>
                      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={`Delete ${s.name}`} onClick={() => remove(s.name)}><Trash2 /></Button>
                    </span>
                  ),
              },
            ]}
          />
        )}
      </Once>
      {setting !== null && <SecretDialog replacing={setting} taken={secrets.map((s) => s.name)} onSaved={refresh} onClose={() => setSetting(null)} />}
    </Section>
  )
}

/** Saves a secret under a new name, or another value for the one it is given. */
function SecretDialog({ replacing, taken, onSaved, onClose }: { replacing: string; taken: string[]; onSaved: () => void; onClose: () => void }) {
  const [name, setName] = useState(replacing)
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const wrong = name !== '' && !/^[A-Za-z_]\w{0,40}$/.test(name)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api(`/v1/secrets/${encodeURIComponent(name)}`, {}, { method: 'PUT', body: { value } })
      toast.success(`Saved. In a check, write ${usage(name)}`)
      onSaved()
      onClose()
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle className="[overflow-wrap:anywhere]">{replacing ? `Replace the value of ${replacing}` : 'Add a secret'}</DialogTitle>
            {replacing && <DialogDescription>The checks that use it send the new value from their next run.</DialogDescription>}
          </DialogHeader>
          {!replacing && (
            <Field label="Name" error={wrong && 'Letters, digits and _ only, and not a digit first'} hint={taken.includes(name) ? 'There is one by this name already: its value is replaced' : `In a check, write ${usage(name || 'name')}`}>
              <Input autoFocus required maxLength={41} value={name} onChange={(e) => setName(e.target.value.trim())} placeholder="stripe_key" aria-label="Name" aria-invalid={wrong} autoComplete="off" />
            </Field>
          )}
          <Field label={replacing ? 'New value' : 'Value'} error={error} hint="Once saved, nobody can read it here">
            <Input autoFocus={!!replacing} required type="password" autoComplete="off" maxLength={8000} value={value} onChange={(e) => (setValue(e.target.value), setError(''))} aria-label={replacing ? 'New value' : 'Value'} aria-invalid={!!error} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!name || wrong || !value || busy}>{replacing ? 'Replace value' : 'Add secret'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
