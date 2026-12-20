'use client'

import { Fragment } from 'react'
import { fmt, percent } from '@/lib/format'

// Stepped bars, after dashboardcn's funnel chart (21st.dev/@noahgdev/components/dashboardcn-funnel-chart):
// one bar per step as a share of the first, with the drop-off between steps.
export function FunnelChart({ steps }: { steps: { name: string; people: number }[] }) {
  const first = steps[0]?.people ?? 0
  const last = steps.at(-1)?.people ?? 0
  return (
    <ol className="flex flex-col gap-1" aria-label="Funnel steps">
      {steps.map((step, i) => {
        const previous = i > 0 ? steps[i - 1]!.people : step.people
        const ofFirst = first > 0 ? step.people / first : 0
        const dropoff = previous > 0 ? 1 - step.people / previous : 0
        return (
          <Fragment key={`${i}-${step.name}`}>
            {i > 0 && (
              <li aria-hidden className="flex items-center gap-2 py-1 pl-3 text-xs text-muted-foreground">
                <span className="h-3 w-px bg-border" />
                <span className="tabular">
                  <span className={dropoff > 0.5 ? 'font-medium text-bad' : undefined}>{percent(dropoff)}</span> drop-off
                </span>
              </li>
            )}
            <li className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-4 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="grid size-5 shrink-0 place-items-center rounded-md bg-accent text-[11px] font-semibold text-accent-foreground tabular">
                    {i + 1}
                  </span>
                  <span className="truncate font-mono text-[13px] font-medium">{step.name}</span>
                </span>
                <span className="flex shrink-0 items-baseline gap-2 tabular">
                  <span className="font-semibold">{fmt(step.people)}</span>
                  <span className="w-14 text-right text-xs text-muted-foreground">{percent(ofFirst)}</span>
                </span>
              </div>
              <div className="h-7 w-full overflow-hidden rounded-lg bg-muted">
                <div
                  className="grow-x h-full rounded-lg bg-primary"
                  style={{
                    width: `${Math.max(ofFirst * 100, step.people > 0 ? 1 : 0)}%`,
                    opacity: 1 - i * (0.5 / Math.max(steps.length - 1, 1)),
                    animationDelay: `${i * 70}ms`,
                  }}
                />
              </div>
            </li>
          </Fragment>
        )
      })}
      {steps.length > 1 && (
        <li className="mt-3 flex items-center justify-between border-t pt-3 text-sm">
          <span className="text-muted-foreground">Overall conversion</span>
          <span className="tabular font-semibold">{percent(first > 0 ? last / first : 0)}</span>
        </li>
      )}
    </ol>
  )
}
