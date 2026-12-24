import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { confirmed } from '@/components/confirm'
import { Braces, Trash2 } from '@/components/icons'
import { type Column, DataTable, Empty, Once, Panel } from '@/components/kit'
import { CodeBlock } from '@/components/setup'
import { Button } from '@/components/ui/button'
import { api, useApi } from '@/lib/api'
import { ago, bytes } from '@/lib/format'
import { useCan } from '@/lib/session'

type Release = { release: string; uploaded_at: string; files: { file: string; bytes: number }[] }
const sizeOf = (r: Release) => r.files.reduce((n, f) => n + f.bytes, 0)

/** The build step that uploads source maps, and those uploaded for this project, by release. */
export function SourceMaps() {
  const list = useApi<{ releases: Release[] }>('/v1/sourcemaps')
  const canWrite = useCan('sourcemaps:write')
  const queryClient = useQueryClient()
  const remove = async (release: string) => {
    if (!(await confirmed({ title: `Delete the source maps of ${release}?`, body: 'Its stack traces will show minified code again.', action: 'Delete' }))) return
    await api(`/v1/sourcemaps/${encodeURIComponent(release)}`, {}, { method: 'DELETE' }).catch((e: Error) => toast.error(e.message))
    await queryClient.invalidateQueries({ queryKey: ['/v1/sourcemaps'] })
  }
  const columns: Column<Release>[] = [
    { key: 'release', header: 'Release', cell: (r) => <span className="block max-w-[28ch] truncate font-semibold" title={r.release}>{r.release}</span>, sort: (r) => r.release },
    {
      key: 'files',
      header: 'Files',
      cell: (r) => <span className="block max-w-[44ch] truncate" title={r.files.map((f) => f.file).join(', ')}><span className="num">{r.files.length}</span> <code className="pl-1.5 font-mono text-xs">{r.files.map((f) => f.file).join(', ')}</code></span>,
      sort: (r) => r.files.length,
    },
    { key: 'size', header: 'Size', cell: (r) => bytes(sizeOf(r)), sort: sizeOf, align: 'right' },
    { key: 'uploaded', header: 'Uploaded', cell: (r) => ago(r.uploaded_at), sort: (r) => r.uploaded_at, align: 'right' },
  ]
  if (canWrite)
    columns.push({
      key: 'delete',
      header: '',
      align: 'right',
      cell: (r) => <Button variant="ghost" size="icon-sm" className="-mr-2 text-muted-foreground" aria-label={`Delete release ${r.release}`} onClick={() => remove(r.release)}><Trash2 /></Button>,
    })
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-11">
      <section className="grid max-w-[46rem] grid-cols-[minmax(0,1fr)] gap-3">
        <p className="text-pretty">Run this after each build. The release is what your app sends as <code>service.version</code>: exceptions of that release then show your own files, lines and code.</p>
        <CodeBlock
          code={`RELEASE=$(git rev-parse --short HEAD)   # your service.version
for f in dist/assets/*.js.map; do
  curl -fsS -X PUT "${window.location.origin}/v1/sourcemaps/$RELEASE/$(basename "$f")" \\
    -H "x-api-key: $OPKLAR_QUERY_KEY" -H 'content-type: application/json' \\
    --data-binary @"$f"
done`}
        />
        <p className="text-sm text-pretty text-muted-foreground">
          A query key from <Link to="/settings" search={{ section: 'keys' }} className="text-foreground underline decoration-faint underline-offset-3 hover:decoration-current">API keys</Link> is enough for this. Keep the maps off your public web server: they are only needed here.
        </p>
      </section>
      <Panel title="Releases">
        <Once of={[list]} rows={3}>
          <DataTable rows={list.data?.releases ?? []} rowKey={(r) => r.release} columns={columns} empty={<Empty icon={<Braces />} title="No source maps yet">Run the step above in your build, and each release appears here as it arrives.</Empty>} />
        </Once>
      </Panel>
    </div>
  )
}
