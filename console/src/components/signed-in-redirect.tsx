import { useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect } from 'react'
import { safeNext } from './shell'

/** /sign-in while already signed in: on to the page that sent you here, or home. */
export function SignedInRedirect() {
  const { next } = useSearch({ from: '/sign-in' })
  const navigate = useNavigate()
  useEffect(() => {
    const to = safeNext(next)
    if (to) navigate({ href: to, replace: true })
    else navigate({ to: '/', replace: true })
  }, [next, navigate])
  return null
}
