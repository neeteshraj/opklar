'use client'

import { useSyncExternalStore } from 'react'

// The query key lives in this browser only and is sent only to the SplitStream API.
const STORAGE = 'splitstream.queryKey'
const listeners = new Set<() => void>()

export const getKey = () => localStorage.getItem(STORAGE)

export function setKey(key: string | null) {
  if (key) localStorage.setItem(STORAGE, key)
  else localStorage.removeItem(STORAGE)
  for (const l of listeners) l()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (e: StorageEvent) => e.key === STORAGE && listener()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export const useKey = () => useSyncExternalStore(subscribe, getKey, () => null)
