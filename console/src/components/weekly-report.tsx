import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ErrorBox, Loading, Panel } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { api, useApi } from '@/lib/api'

type Settings = { enabled: boolean; recipients: string[]; weekday: number; hour: number; email: boolean }
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const hhmm = (h: number) => `${String(h).padStart(2, '0')}:00`

/** When a UTC weekday and hour falls for the person reading, in their own words. */
function local(weekday: number, hour: number) {
  const now = new Date()
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + ((weekday - now.getUTCDay() + 7) % 7), hour))
  return d.toLocaleString(undefined, { weekday: 'long', hour: '2-digit', minute: '2-digit' })
}

/** Settings, Weekly report: who gets the project's reliability report, and when; a preview; send now. */
export function WeeklyReportSettings({ editable }: { editable: boolean }) {
  const { data, error, isLoading } = useApi<Settings>('/v1/reports/weekly')
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<{ enabled: boolean; recipients: string; weekday: number; hour: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null)
  useEffect(() => {
    if (data) setDraft({ enabled: data.enabled, recipients: data.recipients.join('\n'), weekday: data.weekday, hour: data.hour })
  }, [data])
  if (isLoading || !data || !draft) return <Loading rows={4} />
  const recipients = draft.recipients.split(/[\s,;]+/).map((r) => r.trim()).filter(Boolean)
  const changed = draft.enabled !== data.enabled || draft.weekday !== data.weekday || draft.hour !== data.hour || recipients.join() !== data.recipients.join()
  const run = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await what()
      toast.success(done)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const save = () =>
    run(async () => {
      await api('/v1/reports/weekly', {}, { method: 'PUT', body: { enabled: draft.enabled, recipients, weekday: draft.weekday, hour: draft.hour } })
      await queryClient.invalidateQueries({ queryKey: ['/v1/reports/weekly'] })
    }, 'Saved')
  return (
    <div className="grid gap-3">
      <ErrorBox error={error} />
      {!data.email && <p className="rounded-md border bg-card px-3 py-2 text-[12.5px] text-muted-foreground">Email is not set up on this server (SMTP_URL), so the report cannot be sent; you can still preview it.</p>}
      <Panel title="Who gets it, and when" bodyClassName="grid gap-4 p-4">
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={draft.enabled} disabled={!editable || !data.email} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} className="size-4 accent-primary" />
          Send this project&apos;s reliability report every week
        </label>
        <label className="grid max-w-xl gap-1.5">
          <span className="text-[12.5px] font-medium">Send to</span>
          <Textarea value={draft.recipients} disabled={!editable} onChange={(e) => setDraft({ ...draft, recipients: e.target.value })} placeholder={'oncall@acme.example\nlead@acme.example'} className="min-h-20 text-[12.5px]" />
          <span className="text-[11.5px] text-faint">Email addresses, one a line. A team list works well.</span>
        </label>
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          <span>Every</span>
          <Select value={String(draft.weekday)} disabled={!editable} onValueChange={(v) => setDraft({ ...draft, weekday: Number(v) })}>
            <SelectTrigger size="sm" className="h-8 w-36 text-[12.5px]" aria-label="Day">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DAYS.map((d, i) => (
                <SelectItem key={d} value={String(i)} className="text-[12.5px]">{d}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span>at</span>
          <Select value={String(draft.hour)} disabled={!editable} onValueChange={(v) => setDraft({ ...draft, hour: Number(v) })}>
            <SelectTrigger size="sm" className="h-8 w-24 text-[12.5px]" aria-label="Hour (UTC)">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: 24 }, (_, h) => (
                <SelectItem key={h} value={String(h)} className="text-[12.5px]">{hhmm(h)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground">UTC, which is {local(draft.weekday, draft.hour)} where you are</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editable && (
            <Button size="sm" className="h-8 text-[12.5px]" disabled={!changed || busy || (draft.enabled && !recipients.length)} onClick={save}>
              Save
            </Button>
          )}
          <Button variant="outline" size="sm" className="h-8 text-[12.5px]" disabled={busy} onClick={() => run(async () => setPreview(await api('/v1/reports/weekly/preview')), 'This is how it reads now')}>
            Preview
          </Button>
          {editable && data.email && (
            <Button variant="outline" size="sm" className="h-8 text-[12.5px]" disabled={busy || changed || !data.recipients.length} onClick={() => run(() => api('/v1/reports/weekly/send', {}, { method: 'POST' }), `Sent to ${data.recipients.length} ${data.recipients.length === 1 ? 'person' : 'people'}`)}>
              Send now
            </Button>
          )}
          {changed && <span className="text-[12px] text-muted-foreground">Save before sending</span>}
        </div>
      </Panel>
      {preview && (
        <Panel title={preview.subject} bodyClassName="p-0">
          {/* The report's own HTML, sandboxed: no scripts, no access to the console. */}
          <iframe title="The report" sandbox="" srcDoc={preview.html} className="h-[640px] w-full rounded-b-md bg-white" />
        </Panel>
      )}
    </div>
  )
}
