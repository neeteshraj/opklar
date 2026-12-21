// Links into session replay from elsewhere, kept apart from the player so pages that link to it do not load it.
import { Link } from '@tanstack/react-router'
import { Play, UserRound, Zap } from '@/components/icons'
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

/** On a trace: the code profile of its spans, per service, when a profiler labelled samples with their span ids. */
export function ProfileLinks({ traceId }: { traceId: string }) {
  const { data } = useApi<{ profiles: { service: string; type: string; spans: string[]; from: string; to: string }[] }>(`/v1/profiles/trace/${traceId}`)
  // One link per service: its CPU profile when it has one.
  const byService = new Map<string, NonNullable<typeof data>['profiles'][number]>()
  for (const p of data?.profiles ?? []) if (!byService.has(p.service) || p.type === 'cpu') byService.set(p.service, p)
  return [...byService.values()].map((p) => (
    <Link
      key={p.service}
      to="/profiles"
      // The profile's own time, padded: uploads cover ten seconds or so around the spans.
      search={{ service: p.service, type: p.type, spans: p.spans.join(','), trace: traceId, from: new Date(Date.parse(p.from) - 60_000).toISOString(), to: new Date(Date.parse(p.to) + 60_000).toISOString() }}
      className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] text-muted-foreground hover:text-foreground"
    >
      <Zap className="size-3.5" /> Profile{byService.size > 1 ? ` of ${p.service}` : ''}
    </Link>
  ))
}
