import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ArrowLeft, SidebarSimple } from '@/components/icons'
import { Lamp } from '@/components/kit'
import { CommandPalette } from '@/components/palette'
import { Logo, PAGES, placeOf, Sidebar } from '@/components/sidebar'
import { Entrance, SignIn } from '@/components/sign-in'
import { TwoFactor } from '@/components/two-factor'
import { Button } from '@/components/ui/button'
import { DialogOverlay } from '@/components/ui/dialog'
import { type AlertRule, api, useApi, whenSignedOut } from '@/lib/api'
import { useApplyPreferences } from '@/lib/preferences'
import { type Account, clearInvite, confirming, pendingInvite, setProject, useAccount } from '@/lib/session'
import { cn } from '@/lib/utils'

/** Where to go after signing in: a page of the console only, never another site. */
export function safeNext(next: unknown) {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') && !next.startsWith('/sign-in') ? next : null
}

export function Shell() {
  const account = useAccount()
  const config = useQuery({ queryKey: ['auth-config'], queryFn: () => api<{ require_2fa?: boolean }>('/v1/auth/config'), staleTime: 60_000 })
  const location = useRouterState({ select: (r) => r.location })
  useApplyPreferences()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  // Any request that finds the session gone sends the console back to sign-in.
  useEffect(() => whenSignedOut(() => queryClient.setQueryData(['account'], null)), [queryClient])
  // Opened an email confirmation link: confirmed whether or not this browser is signed in.
  useEffect(() => {
    void confirming.then((err) => {
      if (err === null) toast.success('Your email address is confirmed')
      else if (err) toast.error(err.message)
    })
  }, [])
  // Signed out (by choice, or the session ended): the address says so, and remembers the page to come back to.
  const signedOut = !account.isLoading && !account.data
  useEffect(() => {
    if (!signedOut || location.pathname === '/sign-in') return
    const here = `${location.pathname}${location.searchStr}`
    navigate({ to: '/sign-in', search: { next: location.pathname === '/' ? undefined : here }, replace: true })
  }, [signedOut, location.pathname, location.searchStr, navigate])
  const waiting = <div className="grid min-h-svh place-items-center" aria-busy aria-label="Loading"><Logo className="size-8 animate-pulse" /></div>
  if (account.isLoading) return waiting
  if (!account.data)
    return (
      <SignIn
        onDone={async (welcome) => {
          const next = welcome ? '/welcome' : safeNext((location.search as { next?: unknown }).next)
          // In the address before the account loads: /sign-in's own redirect reads it there, and may run last.
          if (welcome) await navigate({ to: '/sign-in', search: { next: '/welcome' }, replace: true })
          queryClient.clear()
          await account.refetch()
          if (next) navigate({ href: next, replace: true })
          else navigate({ to: '/', replace: true })
        }}
      />
    )
  // The server requires two-factor sign-in and this account has none yet: setting it up is all that is open. Until the
  // server has said so, no page shows that would only be refused.
  if (config.isPending && !account.data.user.two_factor) return waiting
  if (config.data?.require_2fa && !account.data.user.two_factor)
    return (
      <Entrance
        wide
        title="Set up two-factor sign-in"
        note="This server asks everyone for a code from an authenticator app as well as their password. Set it up once, then the console opens."
        foot={
          <button
            type="button"
            className="hover:text-foreground"
            onClick={async () => {
              await api('/v1/auth/signout', {}, { method: 'POST' }).catch(() => {})
              queryClient.setQueryData(['account'], null)
            }}
          >
            Sign out
          </button>
        }
      >
        <TwoFactor required />
      </Entrance>
    )
  return <SignedIn account={account.data} />
}

// The sidebar as a page's bar sees it: whether it is out of sight, and how to bring it back.
const SidebarState = createContext({ hidden: false, show: () => {} })
const HIDDEN = 'opklar.nav.hidden'
const wide = matchMedia('(min-width: 64rem)')

function SignedIn({ account }: { account: Account }) {
  const queryClient = useQueryClient()
  // Opened an invitation link while signed in (or just signed in with one): join, and switch to it.
  useEffect(() => {
    const invite = pendingInvite()
    if (!invite) return
    clearInvite()
    api<{ project: { id: string; name: string } }>('/v1/auth/invites/accept', {}, { method: 'POST', body: { invite } }).then(
      async ({ project }) => {
        setProject(project.id)
        await queryClient.invalidateQueries({ queryKey: ['account'] })
        toast.success(`You joined ${project.name}`)
      },
      (err: Error) => toast.error(err.message),
    )
  }, [queryClient])
  // Rules firing now, counted beside Alerts wherever you are.
  const { data: alerts } = useApi<{ rules: AlertRule[] }>('/v1/alerts', {}, { refetchInterval: 30_000 })
  const firing = alerts?.rules.filter((r) => r.enabled && r.state?.state === 'firing').length ?? 0
  const [palette, setPalette] = useState(false)
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDDEN) === 'yes')
  // On a narrow screen the sidebar lies over the page, and only while it is needed.
  const [over, setOver] = useState(false)
  const hide = (yes: boolean) => {
    localStorage.setItem(HIDDEN, yes ? 'yes' : 'no')
    setHidden(yes)
    // The button just pressed is gone: the keyboard goes on from the one that undoes it.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(yes ? '[aria-label="Show the sidebar"]' : '[aria-label="Hide the sidebar"]')?.focus({ preventScroll: true }))
  }
  const path = useRouterState({ select: (r) => r.location.pathname })
  // The getting-started journey has the screen to itself.
  if (path === '/welcome') return <Outlet />
  const sidebar = { account, firing, onSearch: () => (setOver(false), setPalette(true)) }
  return (
    <SidebarState.Provider value={{ hidden, show: () => (wide.matches ? hide(false) : setOver(true)) }}>
      <a href="#main" className="sr-only z-50 rounded-full bg-primary px-4 py-2 font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3">Skip to the page</a>
      <div className="flex h-(--screen) overflow-hidden">
        {!hidden && <aside className="w-64 shrink-0 p-2 pr-0 max-lg:hidden"><Sidebar {...sidebar} onHide={() => hide(true)} /></aside>}
        <div className="flex min-w-0 flex-1 flex-col">
          {account.user.verified === false && <ConfirmEmail email={account.user.email} />}
          <main id="main" tabIndex={-1} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto outline-none"><Outlet /></main>
        </div>
      </div>
      <DialogPrimitive.Root open={over} onOpenChange={setOver}>
        <DialogPrimitive.Portal>
          <DialogOverlay />
          <DialogPrimitive.Content aria-describedby={undefined} className="fixed inset-y-2 left-2 z-50 w-72 max-w-[calc(100vw-1rem)] rounded-xl shadow-near duration-200 outline-none data-open:animate-in data-open:slide-in-from-left-8 data-open:fade-in-0 data-closed:animate-out data-closed:slide-out-to-left-8 data-closed:fade-out-0">
            <DialogPrimitive.Title className="sr-only">Pages</DialogPrimitive.Title>
            <Sidebar {...sidebar} onHide={() => setOver(false)} onNavigate={() => setOver(false)} />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      <CommandPalette pages={PAGES} open={palette} onOpenChange={setPalette} />
    </SidebarState.Provider>
  )
}

/**
 * The top of a page: what it is, how that stands in a word or two, and the page's controls on the right. Deeper in (one
 * service, one trace) it starts with the way back to the list, in the same time range; `back` adds to that list's
 * address, or does something else instead.
 */
export function PageBar({ title, state, children, back }: { title: ReactNode; state?: ReactNode; children?: ReactNode; back?: Record<string, unknown> | (() => void) }) {
  const location = useRouterState({ select: (r) => r.location })
  const here = placeOf(location.pathname)
  const { hidden, show } = useContext(SidebarState)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = `${heading.current?.textContent || 'Console'} | Opklar`
  })
  const { range, from, to } = location.search as Record<string, unknown>
  return (
    <header className="page-bar sticky top-0 z-20 flex min-h-[4.5rem] flex-wrap items-center gap-x-6 gap-y-2.5 bg-background px-(--page-x) py-3">
      {/* On a narrow screen the state stands under the title: neither cuts the other short. */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        <div className="flex max-w-full min-w-0 items-center gap-3">
          <Button variant="outline" size="icon-sm" className={cn('-ml-1 text-muted-foreground', !hidden && 'lg:hidden')} aria-label="Show the sidebar" onClick={show}><SidebarSimple /></Button>
          {typeof back === 'function' ? (
            <Button variant="outline" size="icon-sm" aria-label="Back" onClick={back}><ArrowLeft /></Button>
          ) : (
            here && !here.exact && <Button asChild variant="outline" size="icon-sm"><Link to={here.item.to} search={{ range, from, to, ...back } as never} aria-label={`Back to ${here.item.label}`}><ArrowLeft /></Link></Button>
          )}
          <h1 ref={heading} className="line-clamp-2 min-w-0 font-heading text-2xl font-semibold tracking-[-0.03em] [overflow-wrap:anywhere]">{title}</h1>
        </div>
        {state && <div className="flex max-w-full min-w-0 items-center text-muted-foreground">{state}</div>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2 sm:ml-auto">{children}</div>}
    </header>
  )
}

/** Until the address is confirmed: where the link went, and a way to send another. */
function ConfirmEmail({ email }: { email: string }) {
  const [sending, setSending] = useState(false)
  const resend = () => {
    setSending(true)
    api('/v1/auth/verify/resend', {}, { method: 'POST' })
      .then(() => toast.success(`Sent a new link to ${email}`), (err: Error) => toast.error(err.message))
      .finally(() => setSending(false))
  }
  return (
    <div role="status" className="mx-(--page-x) mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-panel px-4 py-2.5">
      <Lamp tone="amber" />
      <span className="min-w-0 flex-1 basis-60 text-muted-foreground">
        <span className="font-medium text-foreground">{email}</span> is not confirmed yet, so you cannot invite people. Open the link we emailed you.
      </span>
      <Button variant="link" size="sm" onClick={resend} disabled={sending}>{sending ? 'Sending…' : 'Send a new link'}</Button>
    </div>
  )
}
