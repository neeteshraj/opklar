import type { ReactNode } from 'react'
import { Level } from '@/components/kit'
import type { LogLine } from '@/lib/api'
import { clock } from '@/lib/format'
import { cn } from '@/lib/utils'

/** Log lines as they were written, one below the other: when, how bad, and what each says; `aside` stands under it, `end` after it. */
export function LogRows({ lines, aside, end, chosen, className }: { lines: LogLine[]; aside?: (l: LogLine) => ReactNode; end?: (l: LogLine) => ReactNode; chosen?: (l: LogLine) => boolean; className?: string }) {
  return (
    <ul className={cn('grid min-w-0 grid-cols-[minmax(0,1fr)] text-sm', className)}>
      {lines.map((l) => (
        <li key={l.id + l.ns} className={cn('log-row -mx-3 grid min-h-8 grid-cols-[auto_2.75rem_minmax(0,1fr)_auto] items-baseline gap-x-3 rounded-lg px-3 py-1.5', chosen?.(l) && 'bg-fill')}>
          <time dateTime={l.timestamp} className="num text-xs text-muted-foreground">{clock(l.timestamp)}</time>
          <Level level={l.level}>{l.level === 'unknown' ? l.severity_text || '–' : undefined}</Level>
          <span className="min-w-0">
            {/* Bodies are often one long JSON string: it may break anywhere. */}
            <code className="font-mono text-xs leading-5 [overflow-wrap:anywhere]">{l.body}</code>
            {aside?.(l)}
          </span>
          {end?.(l)}
        </li>
      ))}
    </ul>
  )
}
