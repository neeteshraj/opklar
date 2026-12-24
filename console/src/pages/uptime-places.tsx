// Where checks run from: this server, and the places with a small agent of ours.
import { useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { confirmed } from '@/components/confirm'
import { Plus, Trash2 } from '@/components/icons'
import { Field, Lamp, Once, Panel } from '@/components/kit'
import { CodeBlock } from '@/components/setup'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { ago, roughly } from '@/lib/format'
import { type Place, usePlaces } from './uptime-parts'
import type { Check } from './uptime-words'

/** A place reports every minute at least: after three it has gone silent. */
const gone = (p: Place) => !!p.last_seen && Date.now() - Date.parse(p.last_seen) > 3 * 60_000

export function Places({ checks, canEdit }: { checks?: Check[]; canEdit: boolean }) {
  const { answer, places } = usePlaces()
  const queryClient = useQueryClient()
  const [name, setName] = useState<string>()
  const [fresh, setFresh] = useState<Place & { token: string }>()
  const refresh = () => Promise.all(['/v1/uptime/locations', '/v1/uptime'].map((path) => queryClient.invalidateQueries({ queryKey: [path] })))
  const add = async (e: FormEvent) => {
    e.preventDefault()
    try {
      setFresh(await api<Place & { token: string }>('/v1/uptime/locations', {}, { method: 'POST', body: { name } }))
      setName(undefined)
      await refresh()
    } catch (err) {
      toast.error((err as Error).message)
    }
  }
  const remove = async (p: Place) => {
    if (!(await confirmed({ title: `Remove ${p.name}?`, body: "Its agent's token stops working, and its checks go on from their other places.", action: 'Remove' }))) return
    await api(`/v1/uptime/locations/${p.id}`, {}, { method: 'DELETE' }).then(refresh, (e: Error) => toast.error(e.message))
  }
  const about = (id: string, version?: string) => {
    const n = checks?.filter((c) => c.locations.includes(id)).length
    return [n !== undefined && `${n || 'no'} ${n === 1 ? 'check' : 'checks'}`, version?.includes('+browser') && 'with a browser'].filter(Boolean).join(', ')
  }
  const row = 'group flex items-start gap-2.5 py-2.5'
  return (
    <Panel title="Where it is checked from" actions={canEdit && name === undefined && !fresh && <Button size="sm" variant="outline" onClick={() => setName('')}><Plus /> Add a place</Button>} bodyClassName="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Once of={[answer]} rows={3}>
        <ul className="divide-y">
          {[...places].sort((a, b) => Number(gone(b)) - Number(gone(a)) || a.name.localeCompare(b.name)).map((p) => (
            <li key={p.id} className={row}>
              <Lamp tone={gone(p) ? 'amber' : p.last_seen ? 'green' : 'grey'} className="mt-[5.5px]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold" title={`Exported checks call it ${p.id}`}>{p.name}</span>
                <span className="block truncate text-sm text-muted-foreground">{about(p.id, p.version)}</span>
              </span>
              {canEdit && <Button size="icon-sm" variant="ghost" className="-my-1.5 text-muted-foreground opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100" aria-label={`Remove ${p.name}`} onClick={() => remove(p)}><Trash2 /></Button>}
              {gone(p) ? <span className="font-semibold text-warn">silent for {roughly(Date.now() - Date.parse(p.last_seen!))}</span> : <span className="num text-muted-foreground">{p.last_seen ? `heard ${ago(p.last_seen)}` : 'waiting for its agent'}</span>}
            </li>
          ))}
          <li className={row}>
            <Lamp tone="green" className="mt-[5.5px]" />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">This server</span>
              <span className="block text-sm text-muted-foreground">{about('server')}</span>
            </span>
          </li>
        </ul>
      </Once>
      {name !== undefined && (
        <form onSubmit={add} className="rounded-xl bg-panel p-4">
          <Field label="What the place is called" hint="Another region, another cloud or your office, so that one network's trouble does not look like an outage. A small agent runs there. It has to reach this server and the addresses it checks, nothing else.">
            <div className="flex flex-wrap items-center gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Frankfurt" maxLength={60} aria-label="What the place is called" autoFocus className="min-w-40 flex-1 max-sm:basis-full" />
              <Button type="button" variant="ghost" onClick={() => setName(undefined)}>Cancel</Button>
              <Button type="submit" variant="outline" disabled={!name.trim()}>Get its command</Button>
            </div>
          </Field>
        </form>
      )}
      {fresh && (
        <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
          <p className="max-w-[62ch] text-pretty"><b className="font-semibold">{fresh.name}</b> is ready. Run this there: it holds the place's token, which is shown only now.</p>
          <div className="w-full"><CodeBlock code={['docker run -d --restart unless-stopped --name opklar-probe \\', `  -e OPKLAR_URL=${location.origin} \\`, `  -e OPKLAR_PROBE_TOKEN=${fresh.token} \\`, '  ghcr.io/neeteshraj/opklar node dist/services/probe-agent/main.js'].join('\n')} /></div>
          <p className="text-muted-foreground">Then choose {fresh.name} in each check that should run there.</p>
          <Button size="sm" variant="outline" onClick={() => setFresh(undefined)}>Done</Button>
        </div>
      )}
    </Panel>
  )
}
