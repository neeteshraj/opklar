'use client'

import { AlertTriangle, ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { compact, isNum, signedPercent } from '@/lib/format'
import { cn } from '@/lib/utils'

/** A card section, the building block of every page. */
export function Panel({
  title,
  description,
  action,
  children,
  className,
  delay = 0,
}: {
  title?: ReactNode
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
  delay?: number
}) {
  return (
    <section
      className={cn('rise min-w-0 overflow-hidden rounded-2xl border bg-card shadow-card', className)}
      style={{ animationDelay: `${delay}ms` }}
    >
      {(title || action) && (
        <header className="flex items-start justify-between gap-4 px-5 pt-4 pb-2">
          <div className="min-w-0">
            {title && <h2 className="truncate text-[13px] font-semibold tracking-[-0.01em]">{title}</h2>}
            {description && <p className="mt-0.5 text-[12px] text-muted-foreground">{description}</p>}
          </div>
          {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

export function PageHeader({ title, description, children }: { title: ReactNode; description?: ReactNode; children?: ReactNode }) {
  return (
    <div className="rise mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="truncate text-[22px] font-semibold tracking-[-0.025em]">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

/** Animates a number towards its new value, so changes read as movement rather than a flicker. */
export function useTween(target: number, ms = 600) {
  const [value, setValue] = useState(target)
  const from = useRef(target)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      from.current = target
      setValue(target)
      return
    }
    const start = performance.now()
    const a = from.current
    let raf = 0
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / ms)
      const v = a + (target - a) * (1 - (1 - p) ** 3)
      from.current = v
      setValue(v)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return value
}

export function TweenNumber({ value, format, className }: { value: number; format: (n: number) => string; className?: string }) {
  const v = useTween(value)
  // Integers stay integers while counting.
  return <span className={cn('tabular', className)}>{format(Number.isInteger(value) ? Math.round(v) : v)}</span>
}

export function Delta({ value, inverse = false, label = 'vs prev.' }: { value: number | null; inverse?: boolean; label?: string }) {
  if (!isNum(value)) return <span className="text-[11.5px] text-muted-foreground">No earlier data</span>
  const flat = Math.abs(value) < 0.0005
  const good = flat ? null : (value > 0) !== inverse
  const Icon = flat ? Minus : value > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <span className="inline-flex items-center gap-1 text-[11.5px] font-medium">
      <span className={cn('inline-flex items-center gap-0.5 tabular', good === null ? 'text-muted-foreground' : good ? 'text-good' : 'text-bad')}>
        <Icon className="size-3" aria-hidden />
        {/* Past +999%, a multiple reads better: x866 rather than +86,474%. */}
        {flat ? '0%' : value >= 10 ? `×${compact(Math.round(value + 1))}` : signedPercent(value)}
      </span>
      <span className="font-normal text-muted-foreground">{label}</span>
    </span>
  )
}

export function Sparkline({ data, className }: { data: (number | null)[]; className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const w = 112
  const h = 36
  const values = data.map((v) => v ?? 0)
  if (values.length < 2) return null
  const max = Math.max(...values) || 1
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - (v / max) * (h - 6)] as const)
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
  return (
    <svg width={w} height={h} className={cn('overflow-visible text-primary', className)} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity={0.28} />
          <stop offset="1" stopColor="currentColor" stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={`${d} L${w} ${h} L0 ${h}Z`} fill={`url(#${id})`} />
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

export function KpiCard({
  label,
  value,
  format,
  delta,
  spark,
  hint,
  delay = 0,
  loading,
}: {
  label: string
  value: number | null | undefined
  format: (n: number) => string
  delta?: number | null
  spark?: (number | null)[]
  hint?: ReactNode
  delay?: number
  loading?: boolean
}) {
  return (
    <div
      className="rise group relative min-w-0 overflow-hidden rounded-[14px] border bg-card p-4 shadow-card transition-transform hover:-translate-y-px"
      style={{ animationDelay: `${delay}ms` }}
    >
      <div className="text-[12px] font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 h-8 text-[26px] leading-8 font-semibold tracking-[-0.03em]">
        {loading || !isNum(value) ? (
          <span className="inline-block h-6 w-20 animate-pulse rounded-md bg-muted align-middle" />
        ) : (
          <TweenNumber value={value} format={format} />
        )}
      </div>
      <div className="mt-1 h-4">{hint ?? (delta !== undefined && !loading ? <Delta value={delta} /> : null)}</div>
      {spark && (
        <div className="pointer-events-none absolute right-0 bottom-0 hidden opacity-70 transition-opacity group-hover:opacity-100 sm:block">
          <Sparkline data={spark} />
        </div>
      )}
    </div>
  )
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: ReactNode }[]
  label: string
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-[10px] border bg-muted/60 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-7 rounded-[8px] px-3 font-mono text-[11.5px] font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
            value === o.value && 'bg-card text-foreground shadow-[0_1px_2px_rgb(0_0_0/12%),0_0_0_1px_var(--border)]',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      {icon && <div className="mb-1 grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground">{icon}</div>}
      <p className="text-sm font-medium">{title}</p>
      {children && <div className="max-w-md text-[13px] text-muted-foreground">{children}</div>}
    </div>
  )
}

export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <div role="alert" className="rise flex items-start gap-2 rounded-xl border border-bad/30 bg-bad/8 px-4 py-3 text-[13px] text-bad">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      {error instanceof Error ? error.message : String(error)}
    </div>
  )
}

export function Bar({ value, className, color }: { value: number; className?: string; color?: string }) {
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}>
      <div className="grow-x h-full rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color }} />
    </div>
  )
}

export const PALETTE = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--chart-7)', 'var(--chart-8)']
