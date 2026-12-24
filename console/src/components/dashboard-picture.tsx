import type { ReactNode } from 'react'
import { rowsOf } from '@/components/dashboard-rules'
import type { DashboardPanel, PanelView } from '@/lib/api'
import { cn } from '@/lib/utils'

// What each kind of panel looks like from far away, drawn on a sheet of 64 by 24 that is stretched to the panel.
const HEIGHTS = [9, 13, 10, 16, 12, 19, 15, 22, 17, 20]
const flat = (body: ReactNode) => <svg viewBox="0 0 64 24" preserveAspectRatio="none" className="size-full">{body}</svg>
const SHAPES: Record<PanelView, ReactNode> = {
  line: flat(<path d="M0 17C6 15 10 9 17 12S28 20 36 14S50 3 64 6" fill="none" stroke="var(--spark)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />),
  bar: flat(<path d={HEIGHTS.map((h, i) => `M${i * 6.5} 24v-${h}h5v${h}z`).join('')} fill="var(--bar)" />),
  toplist: flat(<path d={[60, 41, 27, 15].map((w, i) => `M0 ${i * 6.4 + 1}h${w}v3h-${w}z`).join('')} fill="var(--spark)" />),
  table: flat(<path d={[24, 17, 21, 14].map((w, i) => `M0 ${i * 6.4 + 1}h${w}v2h-${w}zM46 ${i * 6.4 + 1}h6v2h-6zM58 ${i * 6.4 + 1}h6v2h-6z`).join('')} fill="var(--bar)" />),
  pie: (
    <svg viewBox="0 0 24 24" className="size-full" fill="none" strokeWidth="4.5">
      <circle cx="12" cy="12" r="9" stroke="var(--bar)" />
      <path d="M12 3a9 9 0 0 1 7.8 13.5" stroke="var(--spark)" />
    </svg>
  ),
  stat: <span className="h-full max-h-2.5 w-2/5 rounded-[2px] bg-spark" />,
}

/** A dashboard from far away, in greys: every panel in its place, as wide as it is, with the shape of what it shows. */
export function DashboardPicture({ panels, className }: { panels: Pick<DashboardPanel, 'view' | 'width'>[]; className?: string }) {
  return (
    <span aria-hidden className={cn('flex flex-col gap-1.5 overflow-hidden rounded-xl bg-panel p-4', className)}>
      {rowsOf(panels).map((row, i) => (
        <span key={i} className={cn('grid min-h-0 grid-cols-12 gap-1.5', row.every((p) => p.view === 'stat') ? 'max-h-5 grow basis-0' : 'max-h-14 grow-[2.6] basis-0')}>
          {row.map((p, j) => (
            <span key={j} className="flex min-h-0 min-w-0 items-center rounded-[4px] bg-raised p-1 shadow-hairline" style={{ gridColumn: `span ${p.width}` }}>{SHAPES[p.view]}</span>
          ))}
        </span>
      ))}
    </span>
  )
}
