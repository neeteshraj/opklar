// Export and import as a file, for uptime checks and alert rules: settings to review, keep in a repository, or copy to
// another project. The server matches by name and saves all or none; its message says what is wrong.
import { toast } from 'sonner'
import { Download, FileUp } from '@/components/icons'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { api } from '@/lib/api'
import { download } from '@/lib/dashboard-json'

type Props = { path: string; file: string; what: string; onImported: () => void }
type Result = { created: number; updated: number; unchanged?: number; missing_secrets?: string[] }

/** Lets one choose a JSON file and hands it over. The field is not part of what asked for it: a menu that closes would take it along. */
export function chooseFile(then: (file: File) => void) {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'application/json,.json', hidden: true })
  input.onchange = () => {
    if (input.files?.[0]) then(input.files[0])
    input.remove()
  }
  input.oncancel = () => input.remove()
  document.body.append(input)
  input.click()
}

const actions = ({ path, file, what, onImported }: Props) => ({
  exportAll: () => api(`${path}/export`).then((all) => download(file, JSON.stringify(all, null, 2)), (e: Error) => toast.error(e.message)),
  importAll: () =>
    chooseFile(async (f) => {
      try {
        const r = await api<Result>(`${path}/import`, {}, { method: 'POST', body: JSON.parse(await f.text()) })
        toast.success([`${r.created} created`, `${r.updated} updated`, r.unchanged ? `${r.unchanged} unchanged` : ''].filter(Boolean).join(', '))
        if (r.missing_secrets?.length)
          toast.warning(`Add ${r.missing_secrets.length === 1 ? 'this secret' : 'these secrets'} under Settings, Secrets: until then the checks send {{secret.…}} as it is written. ${r.missing_secrets.join(', ')}`)
        onImported()
      } catch (e) {
        toast.error(e instanceof SyntaxError ? `Not valid JSON: ${e.message}` : (e as Error).message, { duration: 12_000 })
      }
    }),
  exports: `Every ${what}'s settings as JSON`,
  imports: `${what[0]!.toUpperCase()}${what.slice(1)}s from an export: new names are created, the same names updated`,
})

/** The two as items of a menu, inside a DropdownMenuContent. */
export function TransferItems(props: Props) {
  const a = actions(props)
  return (
    <>
      <DropdownMenuItem onSelect={a.exportAll} title={a.exports}><Download /> Export to a file</DropdownMenuItem>
      <DropdownMenuItem onSelect={a.importAll} title={a.imports}><FileUp /> Import from a file</DropdownMenuItem>
    </>
  )
}
