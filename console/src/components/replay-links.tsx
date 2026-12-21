// Links into session replay from elsewhere, kept apart from the player so pages that link to it do not load it.
import { Link } from '@tanstack/react-router'
import { Play, UserRound } from '@/components/icons'
import { useApi } from '@/lib/api'
import { ago } from '@/lib/format'

/** On a trace: the replay of the session it began in, when there is one. */
export function ReplayLink({ traceId }: { traceId: string }) {
  const { data } = useApi<{ replay: { session_id: string; at: string } | null }>(`/v1/replays/by-trace/${traceId}`)
  if (!data?.replay) return null
  return (
    <Link to="/replays/$id" params={{ id: data.replay.session_id }} className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] text-muted-foreground hover:text-foreground" title={`Recorded ${ago(data.replay.at)}`}>
      <Play className="size-3.5" /> Session replay
    </Link>
  )
}

/** On a person's page: their recordings. */
export function PersonReplaysLink({ person }: { person: string }) {
  return (
    <Link to="/replays" search={{ person }} className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] text-muted-foreground hover:text-foreground">
      <UserRound className="size-3.5" /> Replays
    </Link>
  )
}
