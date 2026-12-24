import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api } from '@/lib/api'
import { setLive } from '@/lib/live'
import { type Account, readTimes, useAccount } from '@/lib/session'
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
  accent?: Accent
  scale?: '90' | '100' | '110' | '125'
  motion?: 'system' | 'reduce'
  times?: 'relative' | 'exact'
  live?: 5 | 10 | 30 | 60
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
    readTimes(preferences)
    queryClient.setQueryData<Account | null>(['account'], (a) => (a ? { ...a, preferences } : a))
    return preferences
  }
}

/** Puts the stored preferences into effect: theme, density, colour, size and motion. Mounted once, in the shell. (Times: `readTimes`.) */
export function useApplyPreferences() {
  const p = usePreferences()
  useEffect(() => {
    if (p.theme) setTheme(p.theme)
  }, [p.theme])
  useEffect(() => {
    document.documentElement.dataset.density = p.density ?? 'comfortable'
  }, [p.density])
  // The main colour: the theme's own unless one is chosen; each accent has a shade for light and for dark.
  useEffect(() => {
    const root = document.documentElement
    const a = p.accent && p.accent !== 'ink' ? ACCENTS[p.accent] : null
    for (const [name, i] of [['--accent-light', 0], ['--accent-dark', 1]] as const) {
      if (a) root.style.setProperty(name, a[i])
      else root.style.removeProperty(name)
    }
    root.dataset.accent = a ? 'custom' : ''
  }, [p.accent])
  useEffect(() => {
    const zoom = p.scale && p.scale !== '100' ? String(Number(p.scale) / 100) : ''
    document.documentElement.style.zoom = zoom
    // The window's height grows with it; --screen takes that back.
    document.documentElement.style.setProperty('--zoom', zoom || null)
  }, [p.scale])
  useEffect(() => {
    document.documentElement.dataset.motion = p.motion ?? 'system'
  }, [p.motion])
  // Live from the start of a browser session, unless live was already switched on or off in this one.
  useEffect(() => {
    if (p.live && sessionStorage.getItem('opklar.live') === null) setLive(p.live)
  }, [p.live])
}

export type Accent = 'ink' | 'violet' | 'blue' | 'teal' | 'green' | 'amber' | 'rose'
/** Each accent's shade on light pages, then on dark ones: a button's words read on either. Ink is the theme's own, stored as no accent. */
export const ACCENTS: Record<Accent, [string, string]> = {
  ink: ['#0c0e12', '#f2f3f5'],
  violet: ['#5a49ee', '#8f82ff'],
  blue: ['#2563eb', '#4f8cff'],
  teal: ['#0f766e', '#2dd4bf'],
  green: ['#15803d', '#3fd59b'],
  amber: ['#b45309', '#f5b04a'],
  rose: ['#e11d48', '#ff6b8f'],
}
