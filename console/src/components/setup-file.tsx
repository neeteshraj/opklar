// Settings, Setup as a file: a project's whole setup as one JSON file, to review, keep in a repository, or start another
// project from. An import is shown first as what it would do (a dry run on the server), and saved only when that is confirmed.
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Download, FileUp, ShieldCheck } from '@/components/icons'
import { Empty, Group, GroupRow } from '@/components/kit'
import { Column, Section } from '@/components/settings-section'
import { chooseFile } from '@/components/transfer'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, useApi } from '@/lib/api'
import { download } from '@/lib/dashboard-json'

const KINDS: [key: string, one: string, many: string][] = [
  ['dashboards', 'dashboard', 'dashboards'],
  ['alert_rules', 'alert rule', 'alert rules'],
  ['schedules', 'on-call schedule', 'on-call schedules'],
  ['routes', 'on-call route', 'on-call routes'],
  ['uptime_checks', 'uptime check', 'uptime checks'],
  ['slos', 'SLO', 'SLOs'],
  ['status_pages', 'status page', 'status pages'],
]
type Change = { create: string[]; update: string[]; unchanged: string[] }
type DryRun = Record<string, Change | unknown> & { left_alone: string[]; missing_secrets: string[] }

const EXPORT = '/v1/configuration/export'
const IMPORT = '/v1/configuration/import'
const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1)

export function SetupFile({ editable }: { editable: boolean }) {
  const holds = useApi<Record<string, unknown[]>>(editable ? EXPORT : null).data
  const [pending, setPending] = useState<{ body: unknown; name: string; preview: DryRun } | null>(null)
  const parts = holds ? KINDS.flatMap(([k, one, many]) => (holds[k]?.length ? [`${holds[k].length} ${holds[k].length === 1 ? one : many}`] : [])) : []
  const exportAll = () => api(EXPORT).then((r) => download('project-setup', JSON.stringify(r, null, 2)), (e: Error) => toast.error(e.message))
  const choose = async (file: File) => {
    try {
      const body = JSON.parse(await file.text())
      setPending({ body, name: file.name, preview: await api<DryRun>(IMPORT, { dry_run: 'true' }, { method: 'POST', body }) })
    } catch (e) {
      toast.error(e instanceof SyntaxError ? `Not valid JSON: ${e.message}` : (e as Error).message, { duration: 15_000 })
    }
  }
  return (
    <Section id="setup" lead="The whole setup as one file: to review, to keep in a repository, or to start another project from.">
      {editable ? (
        <Column>
          <Group>
            <GroupRow label="Export" hint={`${parts.length ? capital(parts.join(', ')) : 'Dashboards, alert rules, on-call, uptime checks, SLOs and status pages'}. Secrets are never in it.`}>
              <Button size="sm" variant="outline" onClick={exportAll}><Download /> Export</Button>
            </GroupRow>
            <GroupRow label="Import" hint="Changes what has the same name, adds what is new, and deletes nothing. You see what it would do before anything is saved.">
              <Button size="sm" variant="outline" onClick={() => chooseFile(choose)}><FileUp /> Choose a file</Button>
            </GroupRow>
          </Group>
        </Column>
      ) : (
        <Empty icon={<ShieldCheck />} title="Your role does not include this">It takes the right to change dashboards, alerts and SLOs to export or import the whole setup.</Empty>
      )}
      {pending && <ImportDialog {...pending} onClose={() => setPending(null)} />}
    </Section>
  )
}

/** What an import would do, before it does it. */
function ImportDialog({ body, name, preview, onClose }: { body: unknown; name: string; preview: DryRun; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const all = KINDS.flatMap(([k, , many]) => (k in preview ? [{ kind: capital(many), ...(preview[k] as Change) }] : []))
  const changes = all.filter((c) => c.create.length || c.update.length)
  const same = all.flatMap((c) => c.unchanged)
  const left = preview.left_alone.map((k) => KINDS.find(([x]) => x === k)?.[2] ?? k)
  const run = async () => {
    setBusy(true)
    try {
      await api(IMPORT, {}, { method: 'POST', body })
      toast.success('Setup imported')
      onClose()
      await queryClient.invalidateQueries()
    } catch (e) {
      toast.error((e as Error).message, { duration: 15_000 })
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">Import {name}</DialogTitle>
          <DialogDescription>{changes.length ? 'This is what it changes. Nothing is saved until you import it.' : 'Everything is already as the file says, so there is nothing to import.'}</DialogDescription>
        </DialogHeader>
        <div className="scrollbar-thin grid max-h-[50vh] gap-4 overflow-y-auto">
          {changes.map((c) => (
            <div key={c.kind} className="text-pretty">
              <h3 className="font-semibold">{c.kind}</h3>
              {c.create.length > 0 && <p><span className="text-muted-foreground">New:</span> {c.create.join(', ')}</p>}
              {c.update.length > 0 && <p><span className="text-muted-foreground">Changed:</span> {c.update.join(', ')}</p>}
            </div>
          ))}
          {preview.missing_secrets.length > 0 && (
            <p className="text-pretty text-warn">Uptime checks use secrets this project does not have yet: {preview.missing_secrets.join(', ')}. Add them under Secrets. Until then the checks send {'{{secret.…}}'} as it is written.</p>
          )}
          {same.length > 0 && (
            <details className="text-muted-foreground">
              <summary className="w-fit">{same.length === 1 ? '1 is already as the file says' : `${same.length} are already as the file says`}</summary>
              <p className="pt-1 text-pretty">{same.join(', ')}</p>
            </details>
          )}
          {left.length > 0 && <p className="text-pretty text-muted-foreground">Not in the file, so left as they are: {left.join(', ')}.</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={run} disabled={busy || !changes.length}>Import</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
