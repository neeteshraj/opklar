'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback } from 'react'

/** Page state kept in the URL, so any view can be bookmarked or shared. */
export function useQueryState() {
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const set = useCallback(
    (updates: Record<string, string | string[] | null | undefined>) => {
      const next = new URLSearchParams(params.toString())
      for (const [key, value] of Object.entries(updates)) {
        next.delete(key)
        for (const v of [value ?? []].flat()) if (v !== '') next.append(key, v)
      }
      const query = next.toString()
      router.replace(`${pathname}${query ? `?${query}` : ''}`, { scroll: false })
    },
    [params, pathname, router],
  )
  return { params, set }
}
