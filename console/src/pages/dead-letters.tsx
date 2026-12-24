import { useEffect, useMemo, useRef, useState } from 'react'
import { type Cause, causesOf, lineOf, sentOf, whatAndWho } from '@/components/dead-letters'
import { Check, ChevronDown, ChevronLeft, ChevronRight } from '@/components/icons'
import { CopyButton, Empty, ErrorBox, Loading, Panel, State } from '@/components/kit'
import { CodeBlock } from '@/components/setup'
import { PageBar } from '@/components/shell'
import { Facts } from '@/components/side-sheet'
import { Button } from '@/components/ui/button'
import { type DeadLetter, useApi } from '@/lib/api'
import { ago, clock } from '@/lib/format'
import { cn } from '@/lib/utils'

/** As many as are asked for: there may be more. */
const LIMIT = 300

/** What arrived and could not be stored: why, and what was sent. */
export function DeadLettersPage() {
  const { data, error } = useApi<{ dead_letters: DeadLetter[] }>('/v1/dead-letters', { limit: LIMIT }, { refetchInterval: 10_000 })
  const letters = data?.dead_letters
  const causes = useMemo(() => causesOf(letters ?? []), [letters])
  // The latest is open until one opens or folds another.
  const [chosen, setChosen] = useState<string | null>()
  const open = chosen === undefined ? causes[0]?.key : chosen
  return (
    <>
      <PageBar
        title="Dead letters"
        state={letters?.length ? <State tone="amber">{letters.length === LIMIT ? `${LIMIT} or more` : letters.length} could not be stored</State> : letters && !error && <State tone="green">Nothing failed in the last 30 days</State>}
      />
      <div className="page @container">
        <ErrorBox error={error} />
        {!letters ? !error && <Loading rows={4} /> : letters.length === 0 ? !error && (
          <Empty icon={<Check />} title="Everything that was accepted was stored">Should something fail, it is not lost: it stays here for 30 days, with the reason and what was sent. What is refused on arrival is not here: its sender is told why.</Empty>
        ) : (
          <>
            <ul className="-mt-2">
              {causes.map((c) => (
                <li key={c.key} className="border-b last:border-0">
                  <button type="button" aria-expanded={open === c.key} onClick={() => setChosen(open === c.key ? null : c.key)} className="group -mx-3 flex w-[calc(100%+1.5rem)] items-center gap-4 rounded-lg px-3 py-3.5 text-left hover:bg-row-hover">
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 font-semibold [overflow-wrap:anywhere]">{c.reason}</span>
                      <span className="num block text-muted-foreground">{whatAndWho(c.letters)}</span>
                    </span>
                    <span className="num shrink-0 text-sm text-muted-foreground">{ago(c.letters[0]!.failed_at)}</span>
                    <ChevronDown className="size-3.5 text-muted-foreground transition-transform group-aria-expanded:rotate-180" />
                  </button>
                  {open === c.key && <Sent letters={c.letters} path={c.path} />}
                </li>
              ))}
            </ul>
            <Again oldest={letters.at(-1)!} />
          </>
        )}
      </div>
    </>
  )
}

/** One of those with the same cause: what was sent, the wrong field marked, and beside it the error as it was written. */
function Sent({ letters, path }: Pick<Cause, 'letters' | 'path'>) {
  // The one being read stays while newer ones arrive: its place in the queue is who it is.
  const [reading, setReading] = useState(letters[0]!.source)
  const at = Math.max(0, letters.findIndex((l) => l.source === reading))
  const letter = letters[at]!
  const { lines } = sentOf(letter.payload)
  const wrong = lineOf(lines, path)
  const marked = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    // Within its own box: the page stays where it is.
    const box = marked.current?.parentElement
    if (box) box.scrollTop = marked.current!.offsetTop - box.offsetTop - box.clientHeight / 3
  }, [reading])
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-5 pt-1 pb-8 @4xl:grid-cols-[minmax(0,1fr)_23rem]">
      <figure className="min-w-0 rounded-xl bg-panel">
        <figcaption className="num flex min-h-12 items-center gap-1 pr-2 pl-5 text-sm text-muted-foreground">
          <span className="mr-auto">What was sent</span>
          {letters.length > 1 && (
            <>
              {at + 1} of {letters.length}
              <Button variant="ghost" size="icon-sm" className="ml-1" aria-label="Newer" disabled={at === 0} onClick={() => setReading(letters[at - 1]!.source)}><ChevronLeft /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Older" disabled={at === letters.length - 1} onClick={() => setReading(letters[at + 1]!.source)}><ChevronRight /></Button>
            </>
          )}
          <CopyButton value={lines.join('\n')} label="what was sent" />
        </figcaption>
        <pre className="scrollbar-thin max-h-[26rem] overflow-y-auto pb-4 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {lines.map((line, i) => <span key={i} ref={i === wrong ? marked : undefined} className={cn('block px-5', i === wrong && 'bg-amber-soft')}>{line}</span>)}
        </pre>
      </figure>
      <Facts
        className="content-start"
        rows={[
          ['Refused', clock(letter.failed_at)],
          ['Error', <code className="font-mono text-xs leading-5">{letter.error_type}: {letter.error_message}</code>],
          ['Queue', <code className="font-mono text-xs">{letter.source}</code>],
          ['Cause id', <code className="font-mono text-xs">{letter.stack_hash.slice(0, 8)}</code>],
        ]}
      />
    </div>
  )
}

/** The way to try them once more. It runs in the stream worker, which has the queues and these letters at hand. */
function Again({ oldest }: { oldest: DeadLetter }) {
  const hours = Math.ceil((Date.now() - Date.parse(oldest.failed_at)) / 3_600_000)
  return (
    <Panel title="Send them through again" bodyClassName="grid grid-cols-[minmax(0,1fr)] gap-3">
      <p className="max-w-[68ch] text-pretty text-muted-foreground">Once what caused it is put right, whoever runs the server can have them stored after all:</p>
      <CodeBlock code={`docker compose exec stream-worker node dist/services/stream-worker/replay-dlq.js --since=${hours > 48 ? `${Math.ceil(hours / 24)}d` : `${Math.max(1, hours)}h`}`} />
      <p className="text-sm text-pretty text-muted-foreground">
        <code className="font-mono text-xs">--dry-run</code> only counts them, <code className="font-mono text-xs">--error=trace_id</code> takes those whose error has that text. In Kubernetes run it in a stream-worker pod, with <code className="font-mono text-xs">kubectl exec</code>.
      </p>
    </Panel>
  )
}
