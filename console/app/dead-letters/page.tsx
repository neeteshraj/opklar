'use client'

import { ChevronRight, Copy, Inbox } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { EmptyState, ErrorNotice, PageHeader, Panel } from '@/components/kit'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { type DeadLetter, useApi } from '@/lib/api'
import { ago } from '@/lib/format'
import { cn } from '@/lib/utils'

export default function DeadLettersPage() {
  const { data, error } = useApi<{ dead_letters: DeadLetter[] }>('/v1/dead-letters', { limit: 200 }, { refreshInterval: 10_000 })
  const [open, setOpen] = useState<number | null>(null)
  const rows = data?.dead_letters ?? []
  const groups = new Map<string, number>()
  for (const r of rows) groups.set(r.stack_hash, (groups.get(r.stack_hash) ?? 0) + 1)
  const command = 'make replay-dlq -- --since=1h --dry-run'

  return (
    <>
      <PageHeader title="Dead letters" description="Events that could never be stored, with the error and the payload as it arrived. Kept for 30 days." />
      <ErrorNotice error={error} />
      {data && rows.length > 0 && (
        <div className="rise mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-[13px] shadow-card">
          <span className="text-muted-foreground">After fixing the cause, put them back on the main topic:</span>
          <span className="flex items-center gap-2">
            <code className="rounded-md bg-muted px-2 py-1 font-mono text-[12px]">{command}</code>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="Copy command"
              onClick={async () => {
                await navigator.clipboard.writeText(command)
                toast.success('Copied')
              }}
            >
              <Copy />
            </Button>
          </span>
        </div>
      )}
      <Panel delay={40}>
        {!data ? (
          <div className="flex flex-col gap-2 p-5">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Inbox className="size-5" />} title="Nothing has failed">
            Events that can never be stored, such as malformed payloads, appear here.
          </EmptyState>
        ) : (
          <ul className="divide-y">
            {rows.map((r, i) => {
              let payload = r.payload
              try {
                payload = JSON.stringify(JSON.parse(r.payload), null, 2)
              } catch {}
              const expanded = open === i
              return (
                <li key={`${r.source}-${i}`}>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : i)}
                    className="grid w-full grid-cols-[16px_76px_auto_minmax(0,1fr)_auto] items-start gap-4 px-5 py-3 text-left text-[13px] outline-none hover:bg-muted/50 focus-visible:bg-muted/60"
                  >
                    <ChevronRight className={cn('mt-0.5 size-3.5 text-muted-foreground transition-transform', expanded && 'rotate-90')} />
                    <span className="text-[12px] text-muted-foreground tabular" title={new Date(r.failed_at).toLocaleString()}>
                      {ago(r.failed_at)}
                    </span>
                    <Badge className="bg-bad/12 text-bad hover:bg-bad/12">{r.error_type}</Badge>
                    <span className="line-clamp-2 min-w-0">{r.error_message}</span>
                    <span className="font-mono text-[11.5px] text-muted-foreground" title="Failures with the same cause share this id">
                      {r.stack_hash.slice(0, 8)}
                      {(groups.get(r.stack_hash) ?? 0) > 1 && <span className="ml-1 text-foreground">×{groups.get(r.stack_hash)}</span>}
                    </span>
                  </button>
                  {expanded && (
                    <div className="px-5 pb-4">
                      <p className="mb-2 font-mono text-[11.5px] text-muted-foreground">{r.source}</p>
                      <pre className="max-h-96 overflow-auto rounded-xl bg-muted/60 p-4 font-mono text-[12px] leading-relaxed whitespace-pre-wrap">{payload}</pre>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Panel>
    </>
  )
}
