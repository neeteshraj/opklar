// The signed-in account, and which of its projects the console is looking at. The session itself is an
// HttpOnly cookie the browser sends; scripts never see it.
import { useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { ApiError, api } from './api'
import { setDisplay } from './display'
import { setRelativeTimes } from './format'

export type User = { id: string; email: string; name: string; created_at: string; verified?: boolean; title?: string; avatar?: string; two_factor?: boolean }
/** What a role can allow beyond reading; the server defines them and checks them on every change. */
export type Scope = 'dashboards:write' | 'alerts:write' | 'slos:write' | 'views:write' | 'services:configure' | 'pipelines:write' | 'sourcemaps:write' | 'exceptions:triage' | 'keys:manage' | 'members:manage' | 'roles:manage' | 'project:manage' | 'audit:read' | 'people:erase'
/** A role's id: viewer, editor, admin, or one a project made. */
export type Role = string
export type Project = { id: string; name: string; created_at: string; kind?: 'self'; role?: Role; scopes?: Scope[] }
export type Account = { user: User; projects: Project[]; preferences?: import('@/lib/preferences').Preferences }
export type FreshKey = { id: string; name: string; scope: 'ingest' | 'query'; prefix: string; created_at: string; key: string }

const PROJECT = 'opklar.project'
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
// A link into a given project (from an email, such as the weekly report): ?project=<id> picks it, once, and
// leaves the address. useCurrentProject falls back to the first project when the id is not one of the account's.
{
  const url = new URL(location.href)
  const linked = url.searchParams.get('project')
  if (linked && /^[A-Za-z0-9-]{1,64}$/.test(linked)) {
    localStorage.setItem(PROJECT, linked)
    url.searchParams.delete('project')
    history.replaceState(history.state, '', url)
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useProjectId = () => useSyncExternalStore(subscribe, getProject)

/** How times read, as the account wants them: set before anything is drawn with it, since plain formatters read it from there. */
export function readTimes(p: Account['preferences'] = {}) {
  setDisplay({ timezone: p.timezone, clock: p.clock })
  setRelativeTimes(p.times !== 'exact')
}

/** The account, or null when signed out. */
export function useAccount() {
  return useQuery({
    queryKey: ['account'],
    // After any confirmation link is used, so the account read reflects it.
    queryFn: () => confirming.then(() => api<Account>('/v1/auth/me')).then((a) => (readTimes(a.preferences), a)).catch((err) => (err instanceof ApiError && err.status === 401 ? null : Promise.reject(err))),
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

/**
 * An invitation's secret from the link someone was sent (#invite=...). It travels in the fragment, which
 * browsers never send to a server, so it stays out of access logs and Referer headers.
 */
// Secrets from emailed links (#invite=..., #reset=..., #verify=...): taken when the app loads, before the router's
// redirects drop the fragment, and wiped from the address bar and history. Kept for this tab until used,
// so a reload half way does not lose them.
const fragment = new URLSearchParams(location.hash.slice(1))
for (const key of ['invite', 'reset', 'verify']) {
  const value = fragment.get(key)
  if (!value) continue
  sessionStorage.setItem(`opklar.${key}`, value)
  history.replaceState(history.state, '', location.pathname + location.search)
}
export const pendingInvite = () => sessionStorage.getItem('opklar.invite')
export const clearInvite = () => sessionStorage.removeItem('opklar.invite')
export const pendingReset = () => sessionStorage.getItem('opklar.reset')
export const clearReset = () => sessionStorage.removeItem('opklar.reset')

/** An email confirmation link, used as the app loads (signed in or not): null, or the error it met. */
const verify = sessionStorage.getItem('opklar.verify')
sessionStorage.removeItem('opklar.verify')
export const confirming: Promise<Error | null | undefined> = verify
  ? api('/v1/auth/verify', {}, { method: 'POST', body: { token: verify } }).then(() => null, (err: Error) => err)
  : Promise.resolve(undefined)

/** Whether the account's role in the current project grants a scope. The API checks it too; this only hides what would be refused. */
export const useCan = (scope: Scope) => useCurrentProject()?.scopes?.includes(scope) ?? false
