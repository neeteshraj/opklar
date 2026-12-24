import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { ChevronRight } from '@/components/icons'
import { CopyButton, Empty, ErrorBox, Segmented } from '@/components/kit'
import { failingLine, foldLibraries, readStack, SCRIPT_FRAME, type StackLine } from '@/components/stack-lines'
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
/** A line of the trace, and what its script's source map says of it. */
type Line = StackLine & { at?: Resolved }

/** The code round the line a frame stands at, without the empty lines at its ends; none where that line itself is empty: such a map does not fit. */
function codeOf({ at }: Line) {
  const o = at?.original
  if (!o?.context?.lines[o.line - o.context.first]?.trim()) return null
  const lines = o.context.lines.map((text, i) => ({ n: o.context!.first + i, text }))
  return { broke: o.line, lines: lines.slice(lines.findIndex((l) => l.text.trim()), lines.findLastIndex((l) => l.text.trim()) + 1) }
}
const nameOf = (f: Resolved) => f.function || f.fn || 'anonymous'
/** The file a frame is in: its own one, or the script's address without the site it came from. */
const fileOf = (f: Resolved) => f.original?.source ?? f.url.replace(/^\w+:\/\/[^/]*/, '')
const placeOf = (f: Resolved) => `${fileOf(f)}:${f.original?.line ?? f.line}`

/**
 * The way to a failure, on one grey sheet: the code of the line it broke at and the calls that led there, or the trace
 * as it was recorded. Scripts are mapped back to their own files, lines and code with the source maps uploaded for the
 * release the service reported (service.version).
 */
export function StackTrace({ text, type, message, release, children }: { text: string; type: string; message: string; release: string; children?: ReactNode }) {
  const scripts = SCRIPT_FRAME.test(text)
  const resolution = useQuery({
    queryKey: ['/v1/sourcemaps/resolve', release, text],
    queryFn: () => api<Resolution>('/v1/sourcemaps/resolve', {}, { method: 'POST', body: { release, stacktrace: text.slice(0, 65_536) } }),
    enabled: scripts,
    staleTime: 5 * 60_000,
  })
  const [view, setView] = useState<'original' | 'recorded'>('original')
  const [chosen, setChosen] = useState<number>()
  if (!text) return <Empty slim title="No stack trace was recorded">All that is known is {message ? <>{type}: {message}</> : type}.</Empty>
  // A first answer that failed is asked for again: until then the trace as it is will do.
  if (resolution.isLoading && !resolution.failureCount) return <div className="placeholder h-60 rounded-xl" aria-busy aria-label="Loading the code" />

  const r = resolution.data
  const mapped = !!r?.resolved
  // The answer holds the frames it could read, in the order of their lines.
  let next = 0
  const lines = readStack(text).map((l): Line => {
    const at = r?.frames[next]
    if (at?.raw !== l.text.trim()) return l
    next++
    return { ...l, at, library: at.original ? /node_modules/.test(at.original.source) : l.library }
  })
  const original = mapped && view === 'original'
  const said = original ? lines.map((l) => (l.at ? `    at ${nameOf(l.at)} (${placeOf(l.at)}:${l.at.original?.column ?? l.at.column})` : l.text)).join('\n') : text

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="relative rounded-xl bg-panel">
        {original ? <Code lines={lines} chosen={chosen} onChoose={setChosen} /> : <Recorded lines={lines} inset={mapped} />}
        <div className="absolute top-2 right-2 flex items-center gap-1">
          {mapped && <Segmented label="Code" value={view} onChange={setView} options={[{ value: 'original', label: 'Original' }, { value: 'recorded', label: 'As recorded' }]} />}
          <CopyButton value={said} label="the stack trace" className="hover:bg-foreground/7" />
        </div>
      </div>
      {resolution.error && <ErrorBox error={`The source maps could not be read: ${resolution.error.message}`} />}
      {(children || r) && <p className="max-w-[92ch] text-sm text-pretty text-muted-foreground">{children} {r && <Maps found={r} release={release} />}</p>}
    </div>
  )
}

/** What the source maps could do for this trace, and what is missing for more. */
function Maps({ found: r, release }: { found: Resolution; release: string }) {
  if (r.resolved) return r.resolved === r.frames.length ? <>Read with the source maps of {r.release}.</> : <>{r.resolved} of {r.frames.length} frames could be read with the source maps of {r.release}.</>
  if (!release) return <>No release is known, so no source maps can be matched. Set <code>service.version</code> (or <code>data-release</code> on the replay script) to your release, and <Upload>upload the maps</Upload> under the same name.</>
  return <>There are no source maps for {release}{r.missing_maps.length > 0 && <>, looked for <code className="font-mono text-xs">{r.missing_maps.slice(0, 3).join(', ')}</code></>}. <Upload>Upload them</Upload> in your build to see the original code here.</>
}
const Upload = ({ children }: { children: ReactNode }) => <Link to="/settings" search={{ section: 'sourcemaps' }} className="text-foreground underline decoration-faint underline-offset-3 hover:decoration-current">{children}</Link>

/** The code of one frame, and under it all of the way there. Press a frame to see its code. */
function Code({ lines, chosen, onChoose }: { lines: Line[]; chosen?: number; onChoose: (i: number) => void }) {
  const way = lines.slice(lines.findIndex((l) => l.frame))
  const readable = (l: Line) => !!codeOf(l)
  const own = way.findIndex((l) => readable(l) && !l.library)
  const shown = way[chosen ?? (own < 0 ? way.findIndex(readable) : own)] ?? way[failingLine(way)]
  const code = shown && codeOf(shown)
  return (
    <>
      <p className="min-h-12 truncate pt-3.5 pr-72 pl-5 font-mono text-sm text-muted-foreground max-sm:pt-13 max-sm:pr-5">{shown?.at && fileOf(shown.at)}</p>
      {code && (
        <pre className="scrollbar-thin overflow-x-auto pb-4 font-mono text-base leading-7">
          <div className="w-max min-w-full">
            {code.lines.map(({ n, text }) => (
              <div key={n} aria-current={n === code.broke || undefined} className={cn('flex gap-5 px-5', n === code.broke && 'bg-red-soft')}>
                <span className="shrink-0 text-right text-muted-foreground select-none" style={{ width: `${String(code.lines.at(-1)!.n).length}ch` }}>{n}</span>
                <span className="whitespace-pre">{text || ' '}</span>
              </div>
            ))}
          </div>
        </pre>
      )}
      {(way.length > 1 || !code) && (
        <div className={cn('scrollbar-thin mx-2 max-h-[24rem] overflow-y-auto pb-3 text-sm', code && 'border-t border-foreground/8 pt-3')}>
          {foldLibraries(way).map((l, i) =>
            Array.isArray(l) ? (
              <Libraries key={i} lines={l} className="px-3">{l.map((x, k) => <Step key={k} line={x} />)}</Libraries>
            ) : (
              <Step key={i} line={l} on={l === shown} broke={!code} onChoose={readable(l) ? () => onChoose(way.indexOf(l)) : undefined} />
            ),
          )}
        </div>
      )}
    </>
  )
}

/** One call on the way: what it is called and where it is. Without any code to show, the one it broke at is red here. */
function Step({ line, on = false, broke = false, onChoose }: { line: Line; on?: boolean; broke?: boolean; onChoose?: () => void }) {
  const row = cn('grid min-h-8 w-full items-center gap-x-5 rounded-lg px-3 text-left font-mono text-muted-foreground', line.at && 'grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]', on && (broke ? 'bg-red-soft' : 'bg-foreground/5'))
  const said = line.at ? (
    <>
      <span className={cn('truncate', !line.library && 'text-foreground', on && 'font-semibold')}>{nameOf(line.at)}</span>
      <span className="truncate" title={line.text.trim()}>{placeOf(line.at)}</span>
    </>
  ) : (
    <span className="truncate" title={line.text}>{line.text.trim()}</span>
  )
  return onChoose ? <button type="button" aria-pressed={on} onClick={onChoose} className={cn(row, 'hover:bg-foreground/5')}>{said}</button> : <div className={row}>{said}</div>
}

/** The trace as it came, with the line it broke at. */
function Recorded({ lines, inset }: { lines: Line[]; inset: boolean }) {
  const broke = lines[failingLine(lines)]
  const row = (l: Line, i: number) => <div key={i} className={cn('px-5', l === broke ? 'bg-red-soft' : l.library && 'text-muted-foreground')}>{l.text || ' '}</div>
  return (
    <pre className={cn('scrollbar-thin max-h-[36rem] overflow-auto pt-3.5 pb-4 font-mono text-sm leading-6', inset && 'pt-13')}>
      <div className="w-max min-w-full">
        {foldLibraries(lines).map((l, i) => (Array.isArray(l) ? <Libraries key={i} lines={l} className="px-5">{l.map(row)}</Libraries> : row(l, i)))}
      </div>
    </pre>
  )
}

/** Frames of packages and the runtime, folded: the fault is rarely there. */
function Libraries({ lines, children, className }: { lines: Line[]; children: ReactNode; className?: string }) {
  const n = lines.filter((l) => l.frame).length
  return (
    <details className="group">
      <summary className={cn('flex min-h-8 cursor-pointer list-none items-center gap-1.5 font-sans text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden', className)}>
        <ChevronRight className="size-3 transition-transform group-open:rotate-90" />
        {n} {n === 1 ? 'frame' : 'frames'} in libraries
      </summary>
      {children}
    </details>
  )
}
