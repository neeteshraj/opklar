// The signed-in account, and which of its projects the console is looking at. The session itself is an
// HttpOnly cookie the browser sends; scripts never see it.
import { useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { ApiError, api } from './api'

export type User = { id: string; email: string; name: string; created_at: string }
export type Project = { id: string; name: string; created_at: string; kind?: 'self' }
export type Account = { user: User; projects: Project[] }
export type FreshKey = { id: string; name: string; scope: 'ingest' | 'query'; prefix: string; created_at: string; key: string }

const PROJECT = 'oriel.project'
const listeners = new Set<() => void>()
const notify = () => {
  for (const l of listeners) l()
}
export const getProject = () => localStorage.getItem(PROJECT)
export function setProject(id: string | null) {
  if (id) localStorage.setItem(PROJECT, id)
  else localStorage.removeItem(PROJECT)
  notify()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useProjectId = () => useSyncExternalStore(subscribe, getProject)

/** The account, or null when signed out. */
export function useAccount() {
  return useQuery({
    queryKey: ['account'],
    queryFn: () => api<Account>('/v1/auth/me').catch((err) => (err instanceof ApiError && err.status === 401 ? null : Promise.reject(err))),
    retry: false,
    staleTime: 5 * 60_000,
  })
}

/** The project in use: the one picked, if it is still one of the account's, else the first. */
export function useCurrentProject() {
  const account = useAccount()
  const picked = useProjectId()
  const projects = account.data?.projects ?? []
  return projects.find((p) => p.id === picked) ?? projects[0]
}

// Keys come back once, at sign-up or creation; the welcome screen shows them from here, then they are gone.
let fresh: FreshKey[] = []
export const rememberFreshKeys = (keys: FreshKey[]) => {
  fresh = keys
}
export const takeFreshKeys = () => {
  const keys = fresh
  fresh = []
  return keys
}
