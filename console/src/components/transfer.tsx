// Export and Import as JSON, for uptime checks and alert rules: settings to review, keep in a repository, or
// copy to another project. The server matches by name and saves all or none; its message says what is wrong.
import { useRef } from 'react'
import { toast } from 'sonner'
import { Download, FileUp } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { download } from '@/lib/dashboard-json'

type Result = { created: number; updated: number; unchanged?: number; missing_secrets?: string[] }

/** `summarize`: what an import did, in words, when its answer is not one kind's counts. */
export function Transfer({ path, file, what, onImported, summarize }: { path: string; file: string; what: string; onImported: () => void; summarize?: (r: unknown) => string }) {
  const input = useRef<HTMLInputElement>(null)
  const exportAll = async () => {
    try {
      download(file, JSON.stringify(await api(`${path}/export`), null, 2))
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const importFile = async (f: File) => {
    try {
      const r = await api<Result>(`${path}/import`, {}, { method: 'POST', body: JSON.parse(await f.text()) })
      toast.success(summarize ? summarize(r) : [`${r.created} created`, `${r.updated} updated`, r.unchanged ? `${r.unchanged} unchanged` : ''].filter(Boolean).join(', '))
      if (r.missing_secrets?.length)
        toast.warning(`Add ${r.missing_secrets.length === 1 ? 'this secret' : 'these secrets'} under Settings, Secrets: until then the checks send {{secret.…}} as it is written. ${r.missing_secrets.join(', ')}`)
      onImported()
    } catch (e) {
      toast.error(e instanceof SyntaxError ? `Not valid JSON: ${e.message}` : (e as Error).message, { duration: 12_000 })
    }
  }
  return (
    <>
      <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={exportAll} title={`Every ${what}'s settings as JSON`}>
        <Download className="size-3.5" /> Export
      </Button>
      <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => input.current?.click()} title={`${what[0]!.toUpperCase()}${what.slice(1)}s from an export: new names are created, the same names updated`}>
        <FileUp className="size-3.5" /> Import
      </Button>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void importFile(f)
        }}
      />
    </>
  )
}
