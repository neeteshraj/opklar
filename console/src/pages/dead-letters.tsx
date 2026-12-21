import { ChevronRight, Inbox } from '@/components/icons'
import { useState } from 'react'
import { CopyButton, Empty, ErrorBox, Loading } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { type DeadLetter, useApi } from '@/lib/api'
import { clock } from '@/lib/format'
import { cn } from '@/lib/utils'

// The replay runs inside the stream worker, which has the brokers and the dead-letter table at hand.
const REPLAY = 'docker compose exec stream-worker node dist/services/stream-worker/replay-dlq.js --since=1h'

export function DeadLettersPage() {
  const { data, error, isLoading } = useApi<{ dead_letters: DeadLetter[] }>('/v1/dead-letters', { limit: 300 }, { refetchInterval: 10_000 })
  const [open, setOpen] = useState<number | null>(null)
  const rows = data?.dead_letters ?? []
  const same = new Map<string, number>()
  for (const r of rows) same.set(r.stack_hash, (same.get(r.stack_hash) ?? 0) + 1)
  return (
    <>
      <PageBar title="Dead letters" />
      <ErrorBox error={error} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-[12px] text-muted-foreground">
          Once the cause is fixed, send them through again:
          <code className="num flex items-center gap-1 rounded-md border bg-panel pl-2 text-[11.5px] text-foreground">
            {REPLAY}
            <CopyButton value={REPLAY} label="the replay command" />
          </code>
          <span className="text-faint">--error=TEXT for one cause, --dry-run to count first; in Kubernetes, kubectl exec into a stream-worker pod.</span>
        </div>
      )}
      {isLoading ? <Loading /> : rows.length === 0 ? <Empty icon={<Inbox className="size-5" />} title="Nothing has failed">Data that could never be stored appears here, with the error and the original payload.</Empty> : (
        <div className="text-[12.5px]">
          {rows.map((r, i) => {
            let payload = r.payload
            try {
              payload = JSON.stringify(JSON.parse(r.payload), null, 2)
            } catch {}
            const expanded = open === i
            return (
              <div key={`${r.source}${i}`} className="border-b border-border/50">
                <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : i)} className="flex min-h-8 w-full items-center gap-3 px-4 py-1.5 text-left hover:bg-row-hover">
                  <ChevronRight className={cn('size-3 shrink-0 text-faint transition-transform', expanded && 'rotate-90')} />
                  <span className="num min-w-28 shrink-0 whitespace-nowrap text-faint">{clock(r.failed_at)}</span>
                  <span className="num shrink-0 text-error">{r.error_type}</span>
                  <span className="min-w-0 flex-1 truncate">{r.error_message}</span>
                  <span className="num shrink-0 text-[11px] text-faint" title="Failures with the same cause share this id">{r.stack_hash.slice(0, 8)}{(same.get(r.stack_hash) ?? 0) > 1 && ` ×${same.get(r.stack_hash)}`}</span>
                </button>
                {expanded && (
                  <div className="px-4 pb-3">
                    <div className="num mb-1 text-[11px] text-faint">{r.source}</div>
                    <pre className="scrollbar-thin num max-h-80 overflow-auto rounded-[3px] border bg-panel p-3 text-[11.5px] whitespace-pre-wrap">{payload}</pre>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}
