import { useQueryClient } from '@tanstack/react-query'
import { Braces, Trash2 } from '@/components/icons'
import { Empty, ErrorBox, Loading, Panel } from '@/components/kit'
import { CodeBlock } from '@/components/setup'
import { api, useApi } from '@/lib/api'
import { ago, bytes } from '@/lib/format'
import { useCan } from '@/lib/session'

type Release = { release: string; uploaded_at: string; files: { file: string; bytes: number }[] }

/** The source maps uploaded for this project, by release, and the build step that uploads them. */
export function SourceMaps() {
  const { data, error, isLoading } = useApi<{ releases: Release[] }>('/v1/sourcemaps')
  const canWrite = useCan('sourcemaps:write')
  const queryClient = useQueryClient()
  const origin = window.location.origin
  const remove = async (release: string) => {
    if (!window.confirm(`Delete the source maps of release ${release}? Its stack traces will show minified code again.`)) return
    await api(`/v1/sourcemaps/${encodeURIComponent(release)}`, {}, { method: 'DELETE' })
    await queryClient.invalidateQueries({ queryKey: ['/v1/sourcemaps'] })
  }
  return (
    <div className="grid gap-3">
      <Panel title="Upload in your build" bodyClassName="grid gap-3 p-4 text-[12.5px] text-muted-foreground">
        <p>
          Browser code is minified, so its stack traces point at one long line. Upload each script&apos;s map after the build, under the release your app reports as <span className="num text-foreground">service.version</span>. Exceptions from that release then show the original file, line and code.
        </p>
        <CodeBlock
          code={`RELEASE=$(git rev-parse --short HEAD)   # the same value your app sends as service.version
for f in dist/assets/*.js.map; do
  curl -fsS -X PUT "${origin}/v1/sourcemaps/$RELEASE/$(basename "$f")" \\
    -H "x-api-key: $ORIEL_QUERY_KEY" -H 'content-type: application/json' \\
    --data-binary @"$f"
done`}
        />
        <p>Keep maps off your public web server: Opklar only needs them here. A query key from API keys works in CI.</p>
      </Panel>
      <Panel title="Uploaded" bodyClassName="p-1">
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading rows={3} />
        ) : !data?.releases.length ? (
          <Empty icon={<Braces className="size-5" />} title="No source maps yet">Run the step above in your build. Releases appear here as they arrive.</Empty>
        ) : (
          <ul className="grid">
            {data.releases.map((r) => (
              <li key={r.release} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b px-3 py-2.5 last:border-0">
                <div className="grid min-w-0 gap-0.5">
                  <span className="num text-[13px]">{r.release}</span>
                  <span className="truncate text-[11.5px] text-muted-foreground" title={r.files.map((f) => f.file).join(', ')}>
                    {r.files.length} {r.files.length === 1 ? 'file' : 'files'}, {bytes(r.files.reduce((n, f) => n + f.bytes, 0))}, uploaded {ago(r.uploaded_at)}: {r.files.slice(0, 3).map((f) => f.file).join(', ')}
                    {r.files.length > 3 && '…'}
                  </span>
                </div>
                {canWrite && (
                  <button type="button" onClick={() => remove(r.release)} aria-label={`Delete release ${r.release}`} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground">
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}
