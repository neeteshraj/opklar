import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { usePeople } from '@/components/alert-lookups'
import { and } from '@/components/alert-words'
import { Empty, Field, Lamp, Once, Panel } from '@/components/kit'
import { everyText, RepeatFields, repeatBody, type RepeatValue } from '@/components/repeat-fields'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'
import { fromField, toField } from '@/lib/display'
import { ago, between, until } from '@/lib/format'
import { iso } from '@/lib/time'

const DAY = 86_400_000
type SilenceWindow = { id: string; reason: string; starts_at: string; ends_at: string; services: string[]; created_by: string; repeat?: 'none' | 'daily' | 'weekly' }

/**
 * Planned quiet: windows set ahead of time, for chosen services or every rule. Rules still evaluate and record;
 * nobody is told while one lasts, and what still fires at its end is sent then. `idle` where no rule could be silenced:
 * then it is only there when one is planned all the same.
 */
export function Silences({ canEdit, idle = false }: { canEdit: boolean; idle?: boolean }) {
  const answer = useApi<{ windows: SilenceWindow[] }>('/v1/alerts/windows', {}, { refetchInterval: 60_000 })
  const queryClient = useQueryClient()
  const person = usePeople()
  const [planning, setPlanning] = useState(false)
  const windows = answer.data?.windows ?? []
  // The rules under it are silent or loud from now on, too.
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['/v1/alerts/windows'] }).then(() => queryClient.invalidateQueries({ queryKey: ['/v1/alerts'] }))
  if (!windows.length && (idle || !canEdit)) return null
  return (
    <Panel title="Planned silences" actions={canEdit && <Button size="sm" variant="outline" onClick={() => setPlanning(true)}>Plan a silence</Button>}>
      <Once of={[answer]} rows={2}>
        {windows.length ? (
          <div className="@container">
            <ul className="grid grid-cols-[9px_minmax(0,1fr)_auto] gap-x-3 divide-y @2xl:grid-cols-[9px_minmax(0,1fr)_auto_auto]">
              {windows.map((w) => {
                const over = Date.parse(w.ends_at) <= Date.now()
                const on = !over && Date.parse(w.starts_at) <= Date.now()
                return (
                  <li key={w.id} className="col-span-full grid grid-cols-subgrid items-center py-2.5">
                    <Lamp tone={on ? 'amber' : 'grey'} className="mt-[5.5px] self-start" />
                    <span className="grid min-w-0">
                      <span className="font-semibold text-pretty">{w.reason}</span>
                      <span className="text-sm text-pretty text-muted-foreground">{w.services.length ? `For ${and(w.services)}` : 'For every rule'}, planned by {person(w.created_by).first}</span>
                    </span>
                    <span className="num text-muted-foreground @max-2xl:col-start-2 @max-2xl:row-start-2 @max-2xl:text-sm @max-2xl:text-foreground">{over ? `ended ${ago(w.ends_at)}` : on ? `now, until ${until(w.ends_at)}` : between(w.starts_at, w.ends_at)}{!over && everyText(w.repeat) && `, ${everyText(w.repeat)}`}</span>
                    {canEdit && !over && (
                      <Button size="sm" variant="ghost" className="-mr-3.5 justify-self-end @max-2xl:col-start-3 @max-2xl:row-span-2 @max-2xl:row-start-1" onClick={() => api(`/v1/alerts/windows/${w.id}`, {}, { method: 'DELETE' }).then(refresh, (e: Error) => toast.error(e.message))}>{on ? 'End now' : 'Cancel'}</Button>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        ) : (
          <Empty slim title="None is planned">Before a migration or a release, plan one: nobody is told while it lasts, and what still fires at its end is sent then.</Empty>
        )}
      </Once>
      {planning && <PlanSilence onClose={() => setPlanning(false)} onSaved={() => { setPlanning(false); void refresh() }} />}
    </Panel>
  )
}

function PlanSilence({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState(() => ({ reason: '', starts: toField(Date.now()), ends: toField(Date.now() + 2 * 3_600_000), services: '', every: { repeat: 'none', until: '' } as RepeatValue }))
  const [busy, setBusy] = useState(false)
  const [starts, ends] = [fromField(form.starts), fromField(form.ends)]
  // What the server would refuse.
  const again = { none: Infinity, daily: DAY, weekly: 7 * DAY }[form.every.repeat]
  const wrong = ends <= starts ? 'That is before it starts.' : ends - starts >= again ? 'It has to end before the next one starts.' : ends - starts > 7 * DAY && 'A silence lasts 7 days at the most.'
  const save = async () => {
    setBusy(true)
    try {
      const services = [...new Set(form.services.split(',').map((s) => s.trim()).filter(Boolean))]
      await api('/v1/alerts/windows', {}, { method: 'POST', body: { reason: form.reason, starts_at: iso(starts), ends_at: iso(ends), services, ...repeatBody(form.every) } })
      toast.success('The silence is planned')
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Plan a silence</DialogTitle>
          <DialogDescription>Rules go on watching. Nobody is told while it lasts, and what still fires at its end is sent then.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Why"><Input value={form.reason} aria-label="Why" autoFocus maxLength={200} placeholder="The orders database moves" onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Starts, your time" hint="Within the next 90 days"><Input type="datetime-local" aria-label="Starts" value={form.starts} onChange={(e) => setForm({ ...form, starts: e.target.value })} /></Field>
            <Field label="Ends, your time" hint="After 7 days at the latest" error={wrong}><Input type="datetime-local" aria-label="Ends" value={form.ends} onChange={(e) => setForm({ ...form, ends: e.target.value })} /></Field>
          </div>
          <RepeatFields value={form.every} onChange={(every) => setForm({ ...form, every })} />
          <Field label="Services" hint="Silences the rules that watch one of them, or fire for it."><Input value={form.services} aria-label="Services" placeholder="Every rule, or orders, payments" onChange={(e) => setForm({ ...form, services: e.target.value })} /></Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || !form.reason.trim() || !(starts < ends) || !!wrong}>Plan the silence</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
