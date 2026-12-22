import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Segmented } from '@/components/kit'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

type Resolved = {
  raw: string
  fn: string
  url: string
  line: number
  column: number
  map: string
  function: string | null
  original: { source: string; line: number; column: number; name: string | null; context: { first: number; lines: string[] } | null } | null
}
type Resolution = { release: string; frames: Resolved[]; resolved: number; missing_maps: string[] }

/** Frames that point at a script with a line and column, the kind source maps can resolve. */
const SCRIPT_FRAME = /(?:^\s*at .*|@)\S+\.m?js(?:[?#]\S*)?:\d+:\d+\)?\s*$/m
const LIBRARY = /node_modules|site-packages|node:internal|\/usr\/lib|java\.base|runtime\//

/**
 * An exception's stack trace. Minified JavaScript is mapped back to the original files, lines and code with the
 * source maps uploaded for the release the service reported (service.version); the raw trace is a click away.
 */
export function StackTrace({ text, type, message, release }: { text: string; type: string; message: string; release: string }) {
  const scripts = SCRIPT_FRAME.test(text)
  const resolution = useQuery({
    queryKey: ['/v1/sourcemaps/resolve', release, text],
    queryFn: () => api<Resolution>('/v1/sourcemaps/resolve', {}, { method: 'POST', body: { release, stacktrace: text.slice(0, 65_536) } }),
    enabled: scripts,
    staleTime: 5 * 60_000,
  })
  const [view, setView] = useState<'original' | 'minified'>('original')
  if (!text) return <div className="p-3 text-[12.5px] text-faint">No stack trace was recorded. {type}: {message}</div>
  const r = resolution.data
  const canMap = scripts && r && r.resolved > 0

  return (
    <div>
      {scripts && r && (
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-[11.5px] text-muted-foreground">
          {canMap ? (
            <>
              <span>
                {r.resolved} of {r.frames.length} frames mapped with release <span className="num text-foreground">{r.release}</span>
              </span>
              <span className="ml-auto">
                <Segmented label="Show" value={view} onChange={setView} options={[{ value: 'original', label: 'Original' }, { value: 'minified', label: 'Minified' }]} />
              </span>
            </>
          ) : (
            <span>
              {release ? (
                <>No source maps for release <span className="num text-foreground">{release}</span>{r.missing_maps.length > 0 && <> (looked for <span className="num">{r.missing_maps.slice(0, 3).join(', ')}</span>)</>}. Upload them in your build to see the original code.</>
              ) : (
                <>No release is known, so no source maps can be matched. Set <span className="num">service.version</span> (or <span className="num">data-release</span> on the replay script) to your release, and upload maps under the same name.</>
              )}
            </span>
          )}
        </div>
      )}
      {canMap && view === 'original' ? <Mapped frames={r.frames} head={text.split('\n')[0] ?? ''} /> : <Raw text={text} />}
    </div>
  )
}

function Raw({ text }: { text: string }) {
  return (
    <pre className="num max-h-[480px] overflow-auto p-3 text-[12px] leading-[1.65]">
      {text.split('\n').map((line, i) => (
        // The trace's lines never move: their place is their identity.
        <div key={i} className={cn(i === 0 ? 'font-medium text-foreground' : LIBRARY.test(line) ? 'text-faint' : 'text-muted-foreground')}>
          {line || ' '}
        </div>
      ))}
    </pre>
  )
}

/** Each frame as the original function, file and line; the first few of the app's own frames show their code. */
function Mapped({ frames, head }: { frames: Resolved[]; head: string }) {
  let shown = 0
  return (
    <div className="max-h-[560px] overflow-auto p-3 text-[12px]">
      <div className="num mb-2 font-medium">{head}</div>
      <ol className="grid gap-1.5">
        {frames.map((f, i) => {
          const o = f.original
          const library = o ? /node_modules/.test(o.source) : true
          const withCode = o?.context && !library && shown++ < 3
          return (
            // Frames never move: their place is their identity.
            <li key={i} className={cn('rounded-md', withCode && 'border bg-background')}>
              <div className={cn('num flex flex-wrap items-baseline gap-x-2 px-2 py-1', library ? 'text-faint' : 'text-muted-foreground')}>
                <span className={cn(!library && 'text-foreground')}>{f.function || f.fn || '<anonymous>'}</span>
                {o ? (
                  <span>
                    {o.source}:{o.line}:{o.column}
                  </span>
                ) : (
                  <span title="No source map covers this frame">{f.url.split('/').pop()}:{f.line}:{f.column}</span>
                )}
              </div>
              {withCode && o.context && (
                <pre className="num overflow-x-auto border-t py-1 text-[11.5px] leading-[1.6]">
                  {o.context.lines.map((line, k) => {
                    const n = o.context!.first + k
                    return (
                      <div key={n} className={cn('flex gap-3 px-2', n === o.line && 'bg-error/10 text-foreground')}>
                        <span className="w-8 shrink-0 text-right text-faint select-none">{n}</span>
                        <span className="whitespace-pre">{line || ' '}</span>
                      </div>
                    )
                  })}
                </pre>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
