'use client'

import { type Stats, useApi } from '@/lib/api'
import { buckets, type RangeId, windows } from '@/lib/range'

export type SeriesQuery = {
  event?: string | null
  measure?: string
  property?: string
  group?: string
  where?: string[]
  range: RangeId
  limit?: number
}

const ADDITIVE = new Set(['count', 'unique', 'sum'])

/**
 * One measure over the selected range and the range before it: totals for the KPI and its change,
 * and a filled time series for the chart (zeros for additive measures, gaps for the rest).
 */
export function useSeries(q: SeriesQuery, { refreshInterval = 0, enabled = true } = {}) {
  const { interval, current, previous } = windows(q.range, Date.now(), !!q.group)
  const base = {
    event_name: q.event ?? undefined,
    measure: q.measure ?? 'count',
    property: q.property,
    group_by: q.group,
    where: q.where,
    limit: q.limit ?? 8,
  }
  const iso = (t: number) => new Date(t).toISOString()
  const opts = { refreshInterval }
  const path = enabled ? '/v1/events/stats' : null
  const total = useApi<Stats>(path, { ...base, from: iso(current.from), to: iso(current.to) }, opts)
  const before = useApi<Stats>(path, { ...base, from: iso(previous.from), to: iso(previous.to) }, opts)
  const series = useApi<Stats>(path, { ...base, interval, from: iso(current.from), to: iso(current.to) }, opts)
  const previousSeries = useApi<Stats>(
    q.group ? null : path,
    { ...base, interval, from: iso(previous.from), to: iso(previous.to) },
    opts,
  )

  const fill = ADDITIVE.has(base.measure) ? 0 : null
  const times = buckets(current.from, current.to, interval)
  const previousTimes = buckets(previous.from, previous.to, interval)
  const groups = q.group ? (total.data?.rows ?? []).map((r) => r.group ?? null) : [null]
  const index = new Map((series.data?.rows ?? []).map((r) => [`${r.time}|${r.group ?? ''}`, r.value]))
  const previousIndex = new Map((previousSeries.data?.rows ?? []).map((r) => [r.time, r.value]))
  const keyOf = (i: number) => `s${i}`
  const data = times.map((t, i) => {
    const row: Record<string, string | number | null> = { t }
    groups.forEach((g, gi) => {
      row[keyOf(gi)] = index.get(`${t}|${g ?? ''}`) ?? fill
    })
    if (!q.group) row.previous = previousIndex.get(previousTimes[i]!) ?? fill
    return row
  })

  const value = q.group ? null : (total.data?.rows[0]?.value ?? fill)
  const previousValue = q.group ? null : (before.data?.rows[0]?.value ?? fill)
  return {
    interval,
    data,
    groups: groups.map((g, i) => ({ key: keyOf(i), label: g ?? '(not set)', total: total.data?.rows[i]?.value ?? null })),
    value,
    previousValue,
    spark: data.map((r) => r.s0 as number | null),
    loading: !total.data || !series.data,
    error: total.error ?? series.error ?? before.error ?? previousSeries.error,
  }
}
