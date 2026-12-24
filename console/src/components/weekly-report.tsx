// Settings, Weekly report: when the project's reliability report goes out and to whom, and the report itself as it reads now.
import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { Send } from '@/components/icons'
import { Group, GroupRow, Once, Panel, State, Switch } from '@/components/kit'
import { Column, SaveBar, Section } from '@/components/settings-section'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { api, useApi } from '@/lib/api'
import { displayVersion, onDisplayChange } from '@/lib/display'
import { until } from '@/lib/format'
import { DAYS, hoursOf, nextAt, type Slot, week } from '@/lib/settings'

/** The day and hour are UTC, as the server counts them; here they are shown and chosen on the person's own clock. */
type Settings = { enabled: boolean; recipients: string[]; weekday: number; hour: number; email: boolean }
type Draft = { enabled: boolean; to: string; weekday: number; hour: number }

export function WeeklyReportSettings({ editable }: { editable: boolean }) {
  const answer = useApi<Settings>('/v1/reports/weekly')
  const preview = useApi<{ subject: string; html: string }>('/v1/reports/weekly/preview')
  const queryClient = useQueryClient()
  // The week is read on the person's clock, and their zone is known only after the first drawing.
  const zone = useSyncExternalStore(onDisplayChange, displayVersion)
  const slots = useMemo(() => week(), [zone])
  const [changes, setChanges] = useState<Partial<Draft>>({})
  const [wrong, setWrong] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const saved = answer.data
  const draft = saved && { enabled: saved.enabled, to: saved.recipients.join('\n'), weekday: saved.weekday, hour: saved.hour, ...changes }
  const recipients = draft?.to.split(/[\s,;]+/).filter(Boolean) ?? []
  const changed = !!draft && (draft.enabled !== saved.enabled || draft.weekday !== saved.weekday || draft.hour !== saved.hour || recipients.join() !== saved.recipients.join())
  const slot = draft && slots[draft.weekday * 24 + draft.hour]!
  const change = (c: Partial<Draft>) => (setChanges(c), setWrong([]))
  const set = (c: Partial<Draft>) => change({ ...changes, ...c })
  const at = ({ weekday, hour }: Slot) => set({ weekday, hour })
  const save = async () => {
    try {
      await api('/v1/reports/weekly', {}, { method: 'PUT', body: { enabled: draft!.enabled, recipients, weekday: draft!.weekday, hour: draft!.hour } })
    } catch (e) {
      // The server names an address that is none by its place in the list: "recipients.1: must be an email address".
      const none = [...(e as Error).message.matchAll(/recipients\.(\d+)/g)].map((m) => recipients[Number(m[1])]!)
      if (!none.length) throw e
      return setWrong(none)
    }
    await queryClient.invalidateQueries({ queryKey: ['/v1/reports/weekly'] })
    change({})
  }
  const send = async () => {
    setSending(true)
    try {
      const { sent, failed } = await api<{ sent: number; failed: string[] }>('/v1/reports/weekly/send', {}, { method: 'POST' })
      if (sent) toast.success(`Sent to ${sent} ${sent === 1 ? 'person' : 'people'}`)
      if (failed.length) toast.error(`Not sent to ${failed.join(', ')}`)
    } catch (e) {
      toast.error((e as Error).message)
    }
    setSending(false)
  }
  return (
    <Section
      id="report"
      state={saved && (!saved.email ? <State tone="amber">This server cannot send email</State> : saved.enabled ? `Next at ${until(new Date(nextAt(saved.weekday, saved.hour)).toISOString())}` : 'Off')}
      lead={`One email a week on how the project held up${editable ? ', and what is still to do.' : '. It takes the right to change alerts to set it.'}`}
    >
      <Column>
        <Once of={[answer]} rows={3}>
          {draft && slot && (
            <>
              <Group>
                <GroupRow label="Send it every week" hint={!saved.email && <>Whoever runs the server sets <code className="font-mono">SMTP_URL</code> first. Until then you can read it below.</>}>
                  <Switch on={draft.enabled} disabled={!editable || !saved.email} onChange={(enabled) => set({ enabled })} label="Send it every week" />
                </GroupRow>
                <GroupRow label="When" hint="On your clock. The server counts in UTC, so it comes an hour earlier or later once clocks change.">
                  <Select value={slot.day} disabled={!editable} onValueChange={(day) => at(hoursOf(slots, day).find((s) => s.time === slot.time) ?? hoursOf(slots, day)[0]!)}>
                    <SelectTrigger className="w-36" aria-label="Day"><SelectValue /></SelectTrigger>
                    <SelectContent>{DAYS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
                  </Select>
                  <Select value={String(slot.weekday * 24 + slot.hour)} disabled={!editable} onValueChange={(v) => at(slots[Number(v)]!)}>
                    <SelectTrigger className="num w-28" aria-label="Time"><SelectValue /></SelectTrigger>
                    <SelectContent>{hoursOf(slots, slot.day).map((s) => <SelectItem key={`${s.weekday} ${s.hour}`} value={String(s.weekday * 24 + s.hour)} className="num">{s.time}</SelectItem>)}</SelectContent>
                  </Select>
                </GroupRow>
                <GroupRow label="To" hint={wrong.length ? <span role="alert" className="text-error">Not an email address: {wrong.join(', ')}</span> : editable && 'One address a line. A team’s list works well.'} className="items-start">
                  <Textarea value={draft.to} disabled={!editable} onChange={(e) => set({ to: e.target.value })} placeholder={'oncall@acme.example\nlead@acme.example'} aria-label="To" aria-invalid={wrong.length > 0} className="w-72" />
                </GroupRow>
              </Group>
              <SaveBar changed={changed} ready={!draft.enabled || recipients.length > 0} onUndo={() => change({})} onSave={save} />
            </>
          )}
        </Once>
        <Panel
          title="How it reads today"
          actions={editable && saved?.email && <Button size="sm" variant="outline" disabled={sending || changed || !saved.recipients.length} onClick={send}><Send /> Send it now</Button>}
        >
          <Once of={[preview]} rows={6}>
            <p className="pb-3 text-pretty"><span className="text-muted-foreground">Subject:</span> {preview.data?.subject}</p>
            {/* The letter itself, white in either theme, in a frame as tall as it is. Sandboxed: nothing in it runs. Its links
                open in a tab of their own, since the console refuses to be shown in a frame. */}
            <div className="rounded-xl bg-panel p-2 sm:p-6">
              <iframe
                title="The report"
                sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                srcDoc={preview.data?.html.replace('<head>', '<head><base target="_blank">')}
                onLoad={({ currentTarget: frame }) => { frame.style.height = `${frame.contentDocument!.body.offsetHeight}px` }}
                className="mx-auto block w-full max-w-[38rem] rounded-lg bg-white"
              />
            </div>
          </Once>
        </Panel>
      </Column>
    </Section>
  )
}
