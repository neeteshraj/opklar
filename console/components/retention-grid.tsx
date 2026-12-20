'use client'

import { useState } from 'react'
import type { Retention } from '@/lib/api'
import { fmt, percent } from '@/lib/format'
import { cn } from '@/lib/utils'

const UNIT_LABEL = { day: 'Day', week: 'Week', month: 'Month' } as const

function cohortLabel(iso: string, unit: Retention['unit']) {
  const d = new Date(`${iso}T00:00:00Z`)
  const opts: Intl.DateTimeFormatOptions =
    unit === 'month' ? { month: 'short', year: 'numeric', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' }
  return d.toLocaleDateString(undefined, opts)
}

/** Weighted average across cohorts for each period, counting only cohorts that have reached it. */
export function averages(data: Retention) {
  return Array.from({ length: data.periods }, (_, k) => {
    const reached = data.cohorts.filter((c) => c.returned[k] !== null && c.people > 0)
    const people = reached.reduce((s, c) => s + c.people, 0)
    return people ? reached.reduce((s, c) => s + (c.returned[k] ?? 0), 0) / people : null
  })
}

// After the cohort heatmaps on 21st.dev (spectrumhq's cohort chart): intensity follows the retained share.
export function RetentionGrid({ data }: { data: Retention }) {
  const [hover, setHover] = useState<string | null>(null)
  const avg = averages(data)
  const cell = (share: number | null, key: string, title: string) => {
    if (share === null) return <td key={key} className="p-[3px]" aria-label="not reached yet" />
    // A power curve keeps low shares visible without washing out the high ones.
    const strength = Math.min(1, share) ** 0.65
    return (
      <td key={key} className="p-[3px]">
        <div
          title={title}
          onPointerEnter={() => setHover(key)}
          onPointerLeave={() => setHover(null)}
          className={cn(
            'grid h-9 min-w-12 place-items-center rounded-md text-[11.5px] font-medium tabular transition-transform',
            hover === key && 'scale-[1.06] ring-2 ring-ring',
          )}
          style={{
            background: `color-mix(in oklab, var(--primary) ${Math.round(8 + strength * 82)}%, var(--muted))`,
            color: strength > 0.45 ? 'var(--primary-foreground)' : 'var(--foreground)',
          }}
        >
          {percent(share)}
        </div>
      </td>
    )
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 text-left">
        <thead>
          <tr className="text-[11px] text-muted-foreground">
            <th className="px-2 pb-2 font-medium">Cohort</th>
            <th className="px-2 pb-2 text-right font-medium">People</th>
            {avg.map((_, k) => (
              <th key={k} className="px-1 pb-2 text-center font-mono font-medium">
                {UNIT_LABEL[data.unit]} {k + 1}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.cohorts.map((c) => (
            <tr key={c.cohort}>
              <td className="px-2 text-[12.5px] whitespace-nowrap">{cohortLabel(c.cohort, data.unit)}</td>
              <td className="px-2 text-right text-[12.5px] text-muted-foreground tabular">{fmt(c.people)}</td>
              {c.returned.map((r, k) =>
                cell(
                  r === null ? null : c.people ? r / c.people : 0,
                  `${c.cohort}-${k}`,
                  r === null ? '' : `${fmt(r)} of ${fmt(c.people)} came back in ${UNIT_LABEL[data.unit].toLowerCase()} ${k + 1}`,
                ),
              )}
            </tr>
          ))}
          <tr>
            <td className="border-t px-2 pt-2 text-[12.5px] font-semibold">Average</td>
            <td className="border-t px-2 pt-2 text-right text-[12.5px] text-muted-foreground tabular">
              {fmt(data.cohorts.reduce((s, c) => s + c.people, 0))}
            </td>
            {avg.map((a, k) => (
              <td key={k} className="border-t px-1 pt-2 text-center text-[12px] font-semibold tabular">
                {a === null ? '' : percent(a)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  )
}
