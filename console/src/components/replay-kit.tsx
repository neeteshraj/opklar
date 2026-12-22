// Small pieces the replay list and the player share, kept apart from rrweb so the list does not load it.
import { UserRound } from '@/components/icons'
import { serviceColor } from '@/components/kit'
import { cn } from '@/lib/utils'

export const mmss = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`

export function browserOf(ua: string) {
  const name = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${name} on ${os}` : name
}

/** Two letters of who it was, always in the same colour; a plain figure for someone who never signed in. */
export function Avatar({ name, known, className }: { name: string; known: boolean; className?: string }) {
  const color = serviceColor(name)
  return (
    <span aria-hidden className={cn('grid size-7 shrink-0 place-items-center rounded-full bg-secondary text-[11px] font-semibold text-muted-foreground uppercase', className)} style={known ? { color, backgroundColor: `color-mix(in oklab, ${color} 16%, transparent)` } : undefined}>
      {known ? name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2) || '?' : <UserRound className="size-3.5" />}
    </span>
  )
}
