import { Navigate } from '@tanstack/react-router'
import { useAccount } from '@/lib/session'

/** The console's front door: the start page from the person's preferences, else the overview. */
export function Home() {
  const account = useAccount()
  if (account.isPending) return null
  return <Navigate to={(account.data?.preferences?.home ?? '/overview') as '/overview'} replace />
}
