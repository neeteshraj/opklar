import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api } from '@/lib/api'
import { setDisplay } from '@/lib/display'
import { type Account, useAccount } from '@/lib/session'
import { setTheme } from '@/lib/theme'
import type { Preset } from '@/lib/time'

/** One person's console settings, kept on the server so they follow them to any browser. */
export type Preferences = {
  theme?: 'system' | 'dark' | 'light'
  timezone?: string
  clock?: '24h' | '12h'
  range?: Preset
  home?: string
  wrap_logs?: boolean
  density?: 'comfortable' | 'compact'
  watch?: Watch[]
  coming_from?: ComingFrom
  onboarded?: boolean
  checklist_hidden?: boolean
}
export type Watch = 'services' | 'logs' | 'infrastructure' | 'product'
export type ComingFrom = 'datadog' | 'new-relic' | 'grafana' | 'elastic' | 'signoz' | 'cloudwatch' | 'honeycomb' | 'other' | 'none'

export const usePreferences = (): Preferences => useAccount().data?.preferences ?? {}

/** Saves a change at once; null clears a field. The account in the cache takes the answer, so every page follows. */
export function useSavePreferences() {
  const queryClient = useQueryClient()
  return async (change: { [K in keyof Preferences]?: Preferences[K] | null }) => {
    const { preferences } = await api<{ preferences: Preferences }>('/v1/auth/me/preferences', {}, { method: 'PUT', body: change })
    queryClient.setQueryData<Account | null>(['account'], (a) => (a ? { ...a, preferences } : a))
    return preferences
  }
}

/** Puts the stored preferences into effect: theme, time display and density. Mounted once, in the shell. */
export function useApplyPreferences() {
  const p = usePreferences()
  useEffect(() => {
    if (p.theme) setTheme(p.theme)
  }, [p.theme])
  useEffect(() => setDisplay({ timezone: p.timezone, clock: p.clock }), [p.timezone, p.clock])
  useEffect(() => {
    document.documentElement.dataset.density = p.density ?? 'comfortable'
  }, [p.density])
}
