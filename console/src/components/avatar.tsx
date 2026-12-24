import { cn } from '@/lib/utils'

/** Someone's picture, or the first letter of their name when they have none. */
export function Avatar({ user, className }: { user: { id: string; name: string; avatar?: string }; className?: string }) {
  if (user.avatar)
    return <img src={`/v1/auth/avatars/${encodeURIComponent(user.id)}?v=${user.avatar}`} alt="" className={cn('size-7 shrink-0 rounded-full object-cover', className)} />
  return <span className={cn('grid size-7 shrink-0 place-items-center rounded-full bg-foreground text-sm font-semibold text-background uppercase', className)}>{user.name.slice(0, 1)}</span>
}
