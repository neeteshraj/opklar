import { useSyncExternalStore } from 'react'

export type ThemeChoice = 'light' | 'dark' | 'system'
const KEY = 'opklar.theme'
const listeners = new Set<() => void>()
const media = matchMedia('(prefers-color-scheme: dark)')

const choice = (): ThemeChoice => (localStorage.getItem(KEY) as ThemeChoice) || 'system'
const resolve = (c: ThemeChoice) => (c === 'system' ? (media.matches ? 'dark' : 'light') : c)
function apply() {
  document.documentElement.classList.toggle('dark', resolve(choice()) === 'dark')
  for (const l of listeners) l()
}
media.addEventListener('change', apply)
// public/theme.js sets the class before first paint; this keeps it right if that script did not run.
apply()

export function setTheme(c: ThemeChoice) {
  localStorage.setItem(KEY, c)
  apply()
}

const snapshot = () => `${choice()}|${resolve(choice())}`
export function useTheme() {
  const [c, r] = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    snapshot,
  ).split('|') as [ThemeChoice, 'light' | 'dark']
  return { choice: c, resolved: r }
}
