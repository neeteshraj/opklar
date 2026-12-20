'use client'

import useSWR, { type SWRConfiguration } from 'swr'
import { getKey, setKey } from './key'

// Same origin in production (the query API serves this app); set for `next dev` against a local API.
const BASE = process.env.NEXT_PUBLIC_API_URL ?? ''

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Params = Record<string, string | number | undefined | null | (string | number)[]>

export function url(path: string, params: Params = {}) {
  const u = new URL(`${BASE}${path}`, window.location.origin)
  for (const [k, v] of Object.entries(params)) {
    for (const item of [v].flat()) if (item !== undefined && item !== null && item !== '') u.searchParams.append(k, String(item))
  }
  return u.toString()
}

export async function api<T>(path: string, params: Params = {}): Promise<T> {
  const res = await fetch(url(path, params), { headers: { 'x-api-key': getKey() ?? '' } })
  const body = await res.json().catch(() => ({}))
  if (res.status === 401) {
    setKey(null)
    throw new ApiError(401, 'Your key was not accepted')
  }
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`)
  return body as T
}

/** SWR keyed by path and params; pass null to skip. */
export function useApi<T>(path: string | null, params: Params = {}, config?: SWRConfiguration<T>) {
  return useSWR<T>(path ? [path, JSON.stringify(params)] : null, () => api<T>(path!, params), {
    revalidateOnFocus: false,
    keepPreviousData: true,
    ...config,
  })
}

// ---------- response types ----------

export type StatsRow = { value: number | null; time?: string; group?: string | null }
export type Stats = { event_name: string | null; measure: string; from: string; to: string; rows: StatsRow[] }
export type EventName = { event_name: string; events: string; last_seen: string }
export type Property = { key: string; seen: number; type: string }
export type RecentEvent = {
  event_id: string
  event_name: string
  timestamp: string
  ingested_at: string
  user_id: string
  anonymous_id: string
  experiment_id: string
  variant: string
  properties: string
}
export type Experiment = { experiment_id: string; visitors: number; first_seen: string; last_seen: string }
export type Comparison = {
  absolute_difference: number
  confidence_interval_95: [number, number]
  relative_lift: number | null
  p_value: number
  significant: boolean
}
export type Results = {
  experiment_id: string
  metric: string
  control: string
  variants: { variant: string; visitors: number; conversions: number; conversion_rate: number; vs_control: Comparison | null }[]
  sample_ratio: { p_value: number; mismatch: boolean }
}
export type Funnel = {
  window_seconds: number
  steps: { event_name: string; people: number; conversion_from_previous: number; conversion_from_start: number }[]
}
export type Retention = {
  unit: 'day' | 'week' | 'month'
  periods: number
  cohorts: { cohort: string; people: number; returned: (number | null)[] }[]
}
export type DeadLetter = { failed_at: string; error_type: string; error_message: string; stack_hash: string; source: string; payload: string }

export const RESERVED = new Set(['$exposure', '$identify'])
