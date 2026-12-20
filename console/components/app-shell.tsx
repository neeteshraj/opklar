'use client'

import { Activity, Beaker, Filter, Inbox, LayoutDashboard, LogOut, Moon, Repeat2, Sun, Zap } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTheme } from 'next-themes'
import { type ReactNode, Suspense, use } from 'react'
import { browser } from 'react-dom'
import { SignIn } from '@/components/sign-in'
import { Button } from '@/components/ui/button'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useApi } from '@/lib/api'
import { setKey, useKey } from '@/lib/key'

const NAV = [
  {
    label: 'Analytics',
    items: [
      { href: '/', label: 'Overview', icon: LayoutDashboard },
      { href: '/events/', label: 'Events', icon: Zap },
      { href: '/funnels/', label: 'Funnels', icon: Filter },
      { href: '/retention/', label: 'Retention', icon: Repeat2 },
      { href: '/experiments/', label: 'Experiments', icon: Beaker },
    ],
  },
  {
    label: 'Data',
    items: [
      { href: '/live/', label: 'Live events', icon: Activity },
      { href: '/dead-letters/', label: 'Dead letters', icon: Inbox },
    ],
  },
]

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <Gate>{children}</Gate>
    </Suspense>
  )
}

// The key lives in localStorage, so the signed-in state only exists in the browser. Rendering it there only
// keeps the static HTML from guessing wrong and flashing a sign-in form at signed-in users.
function Gate({ children }: { children: ReactNode }) {
  use(browser('The query key is stored in this browser.'))
  const key = useKey()
  if (!key) return <SignIn />
  return <Shell>{children}</Shell>
}

function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const { data: me } = useApi<{ project_id: string }>('/v1/whoami')
  const active = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href.replace(/\/$/, '')))
  return (
    <SidebarProvider>
      <Sidebar collapsible="icon" variant="inset">
        <SidebarHeader>
          <Link href="/" className="flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <svg viewBox="0 0 32 32" className="size-4" aria-hidden>
                <path d="M6 22l6-7 5 5 9-11" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <span className="min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
              <span className="block text-[14px] font-semibold tracking-[-0.02em]">SplitStream</span>
              <span className="block truncate font-mono text-[11px] text-muted-foreground">{me?.project_id ?? '…'}</span>
            </span>
          </Link>
        </SidebarHeader>
        <SidebarContent>
          {NAV.map((group) => (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarMenu>
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton asChild isActive={active(item.href)} tooltip={item.label}>
                      <Link href={item.href}>
                        <item.icon />
                        <span>{item.label}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))}
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton tooltip="Sign out" onClick={() => setKey(null)}>
                <LogOut />
                <span>Sign out</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur-md md:rounded-t-xl">
          <SidebarTrigger className="-ml-1" />
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle />
          </div>
        </header>
        <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  )
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={dark ? 'Use light theme' : 'Use dark theme'} onClick={() => setTheme(dark ? 'light' : 'dark')}>
          {dark ? <Sun /> : <Moon />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{dark ? 'Light theme' : 'Dark theme'}</TooltipContent>
    </Tooltip>
  )
}

function ShellSkeleton() {
  return (
    <div className="flex min-h-svh">
      <div className="hidden w-64 shrink-0 flex-col gap-3 p-4 md:flex">
        <Skeleton className="h-9 w-40" />
        {Array.from({ length: 7 }, (_, i) => (
          <Skeleton key={i} className="h-7 w-full" />
        ))}
      </div>
      <div className="flex-1 p-8">
        <Skeleton className="mb-6 h-7 w-48" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="mt-4 h-80 rounded-2xl" />
      </div>
    </div>
  )
}
