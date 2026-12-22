// A project's whole setup as one JSON file: to review, keep in a repository, or start another project from. An
// import is shown first as what it would do (a dry run on the server), and saved only when that is confirmed.
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Download, FileUp } from '@/components/icons'
import { Panel } from '@/components/kit'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api } from '@/lib/api'
import { download } from '@/lib/dashboard-json'

const KINDS: [string, string][] = [
  ['dashboards', 'Dashboards'],
  ['alert_rules', 'Alert rules'],
  ['schedules', 'On-call schedules'],
  ['routes', 'On-call routes'],
  ['uptime_checks', 'Uptime checks'],
  ['slos', 'SLOs'],
  ['status_pages', 'Status pages'],
]
type Change = { create: string[]; update: string[]; unchanged: string[] }
type DryRun = Record<string, Change | unknown> & { left_alone: string[]; missing_secrets: string[] }

export function SetupFile({ editable }: { editable: boolean }) {
  const queryClient = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<{ body: unknown; name: string; preview: DryRun } | null>(null)
  const [busy, setBusy] = useState(false)

  const exportAll = () => api('/v1/configuration/export').then((r) => download('project-setup', JSON.stringify(r, null, 2)), (e: Error) => toast.error(e.message))
  const choose = async (file: File) => {
    try {
      const body = JSON.parse(await file.text())
      setPending({ body, name: file.name, preview: await api<DryRun>('/v1/configuration/import', { dry_run: 'true' }, { method: 'POST', body }) })
    } catch (e) {
      toast.error(e instanceof SyntaxError ? `Not valid JSON: ${e.message}` : (e as Error).message, { duration: 15_000 })
    }
  }
  const confirm = async () => {
    if (!pending) return
    setBusy(true)
    try {
      await api('/v1/configuration/import', {}, { method: 'POST', body: pending.body })
      toast.success('Setup imported')
      setPending(null)
      await queryClient.invalidateQueries()
    } catch (e) {
      toast.error((e as Error).message, { duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }
  const changes = pending ? KINDS.filter(([k]) => k in pending.preview).map(([k, label]) => [label, pending.preview[k] as Change] as const) : []
  const nothing = changes.every(([, c]) => !c.create.length && !c.update.length)

  return (
    <Panel bodyClassName="grid gap-3 p-5 text-[12.5px]">
      <p className="text-muted-foreground">
        One file with this project&apos;s dashboards, alert rules, on-call schedules and routes, uptime checks, SLOs and status pages. Where they point at each other (a route at its schedule, a status page at its checks) the file names them, so it works in another project or on another server.
      </p>
      <p className="text-muted-foreground">
        Import matches each part by name (dashboards by title, status pages by address): the same name is updated, a new one created, and one already as the file has it is left alone. You see what it would do before anything is saved; everything is checked first, references too. A kind the file leaves out is left as it is. Secrets are never in the file.
      </p>
      {editable ? (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={exportAll}>
            <Download className="size-3.5" /> Export
          </Button>
          <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => input.current?.click()}>
            <FileUp className="size-3.5" /> Import…
          </Button>
          <input
            ref={input}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void choose(f)
            }}
          />
        </div>
      ) : (
        <p className="text-faint">Exporting and importing the whole setup needs permission to change dashboards, alerts and SLOs.</p>
      )}
      {pending && (
        <Dialog open onOpenChange={(o) => !o && setPending(null)}>
          <DialogContent className="sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>Import {pending.name}?</DialogTitle>
              <DialogDescription>{nothing ? 'Everything in the file is already as it says: nothing would change.' : 'This is what it would do. Nothing is saved until you import.'}</DialogDescription>
            </DialogHeader>
            <div className="grid max-h-[55vh] gap-3 overflow-y-auto text-[12.5px]">
              {changes.map(([label, c]) => (
                <div key={label} className="grid gap-1">
                  <span className="font-medium">{label}</span>
                  {c.create.length > 0 && <span><span className="text-ok">New:</span> {c.create.join(', ')}</span>}
                  {c.update.length > 0 && <span><span className="text-warn">Changed:</span> {c.update.join(', ')}</span>}
                  {c.unchanged.length > 0 && <span className="text-faint">Already the same: {c.unchanged.join(', ')}</span>}
                  {!c.create.length && !c.update.length && !c.unchanged.length && <span className="text-faint">None in the file</span>}
                </div>
              ))}
              {pending.preview.left_alone.length > 0 && (
                <p className="text-faint">Not in the file, so left as they are: {pending.preview.left_alone.map((k) => KINDS.find(([x]) => x === k)?.[1] ?? k).map((l) => (/^[A-Z]{2}/.test(l) ? l : l.toLowerCase())).join(', ')}.</p>
              )}
              {pending.preview.missing_secrets.length > 0 && (
                <p className="text-warn">Uptime checks use secrets this project does not have yet: {pending.preview.missing_secrets.join(', ')}. Add them under Secrets; until then the checks send {'{{secret.…}}'} as it is written.</p>
              )}
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setPending(null)}>Cancel</Button>
              <Button onClick={confirm} disabled={busy || nothing}>Import</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Panel>
  )
}
