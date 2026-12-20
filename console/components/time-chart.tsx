'use client'

import { Area, AreaChart, CartesianGrid, Line, XAxis, YAxis } from 'recharts'
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { compact, fmt } from '@/lib/format'
import { type Interval, tickLabel } from '@/lib/range'

export type Series = { key: string; label: string; color: string }

/**
 * One series: a gradient area, with the previous period as a dashed line when `previousKey` is set.
 * Several series (a split by property): plain lines, so overlaps stay readable.
 */
export function TimeChart({
  data,
  series,
  interval,
  previousKey,
  height = 280,
  connectGaps = false,
}: {
  data: Record<string, string | number | null>[]
  series: Series[]
  interval: Interval
  previousKey?: string
  height?: number
  /** For measures like averages, where an empty bucket has no value rather than zero. */
  connectGaps?: boolean
}) {
  const config: ChartConfig = Object.fromEntries([
    ...series.map((s) => [s.key, { label: s.label, color: s.color }]),
    ...(previousKey ? [[previousKey, { label: 'Previous period', color: 'var(--muted-foreground)' }]] : []),
  ])
  const single = series.length === 1
  return (
    <ChartContainer config={config} className="aspect-auto w-full" style={{ height }}>
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <defs>
          {series.map((s) => (
            <linearGradient key={s.key} id={`fill-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity={0.32} />
              <stop offset="95%" stopColor={s.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis
          dataKey="t"
          tickLine={false}
          axisLine={false}
          tickMargin={10}
          minTickGap={36}
          tickFormatter={(t: string) => tickLabel(t, interval, data.length > 30)}
          className="text-[11px]"
        />
        <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => compact(v)} className="text-[11px]" />
        <ChartTooltip
          cursor={{ stroke: 'var(--border)', strokeWidth: 1 }}
          content={
            <ChartTooltipContent
              indicator="dot"
              labelFormatter={(_, payload) => {
                const t = payload?.[0]?.payload?.t
                return t ? new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
              }}
              formatter={(value, name, item) => (
                <div className="flex w-full items-center justify-between gap-4">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <span className="size-2 rounded-full" style={{ background: item.color }} />
                    {config[String(name)]?.label ?? name}
                  </span>
                  <span className="tabular font-medium text-foreground">{fmt(value as number)}</span>
                </div>
              )}
            />
          }
        />
        {previousKey && (
          <Line
            dataKey={previousKey}
            type="monotone"
            stroke="var(--muted-foreground)"
            strokeOpacity={0.6}
            strokeDasharray="4 4"
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
        )}
        {series.map((s) => (
          <Area
            key={s.key}
            dataKey={s.key}
            type="monotone"
            stroke={s.color}
            strokeWidth={single ? 2 : 1.75}
            fill={single ? `url(#fill-${s.key})` : 'transparent'}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }}
            connectNulls={connectGaps}
            animationDuration={700}
          />
        ))}
      </AreaChart>
    </ChartContainer>
  )
}
