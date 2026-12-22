// A project's whole setup as one JSON file: to review, keep in a repository, or start another project from.
import { useQueryClient } from '@tanstack/react-query'
import { Panel } from '@/components/kit'
import { Transfer } from '@/components/transfer'

const KINDS: Record<string, string> = { dashboards: 'dashboards', alert_rules: 'alert rules', schedules: 'schedules', routes: 'routes', uptime_checks: 'uptime checks', slos: 'SLOs', status_pages: 'status pages' }

/** "3 dashboards (1 new), 2 alert rules (2 new)": per kind, how many were saved and how many of them are new. */
function summarize(r: unknown) {
  const parts = Object.entries(r as Record<string, { created: number; updated: number }>).map(([k, v]) => `${v.created + v.updated} ${KINDS[k] ?? k} (${v.created} new)`)
  return parts.length ? `Imported ${parts.join(', ')}` : 'Nothing to import'
}

export function SetupFile({ editable }: { editable: boolean }) {
  const queryClient = useQueryClient()
  return (
    <Panel bodyClassName="grid gap-3 p-5 text-[12.5px]">
      <p className="text-muted-foreground">
        One file with this project&apos;s dashboards, alert rules, on-call schedules and routes, uptime checks, SLOs and status pages. Where they point at each other (a route at its schedule, a status page at its checks) the file names them, so it works in another project or on another server.
      </p>
      <p className="text-muted-foreground">
        Import matches each part by name (dashboards by title, status pages by address): the same name is updated, a new one created. Everything is checked first, references too, and nothing is saved if anything is wrong. A kind the file leaves out is left as it is, so a file with only <code>alert_rules</code> changes only rules. Secrets are never in the file.
      </p>
      {editable ? (
        <div className="flex gap-2">
          <Transfer path="/v1/configuration" file="project-setup" what="part" summarize={summarize} onImported={() => queryClient.invalidateQueries()} />
        </div>
      ) : (
        <p className="text-faint">Exporting and importing the whole setup needs permission to change dashboards, alerts and SLOs.</p>
      )}
    </Panel>
  )
}
