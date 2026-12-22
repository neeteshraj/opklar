// Links into session replay from elsewhere, kept apart from the player so pages that link to it do not load it.
import { Link } from '@tanstack/react-router'
import { Play, UserRound, Zap } from '@/components/icons'
import { useApi } from '@/lib/api'
import { DataTable, Panel } from '@/components/kit'
import { ago, clock } from '@/lib/format'
import { pathOf } from '@/lib/replay'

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

type Hit = { session_id: string; user_id: string; anonymous_id: string; url: string; at: string; n: number }

/** On an exception or an incident: replays of the people it happened to, opened just before. Nothing when none was recorded. */
export function WatchPanel({ path, params = {} }: { path: string; params?: Record<string, string> }) {
  const { data } = useApi<{ sessions: Hit[]; why: string; counted: 'clicks' | 'requests' | 'times' }>(path, params)
  if (!data?.sessions.length) return null
  return (
    <Panel title="Watch it happen" actions={<span className="text-[11.5px] text-faint">replays {data.why}</span>} bodyClassName="p-1">
      <DataTable
        rows={data.sessions}
        rowKey={(s) => s.session_id}
        columns={[
          { key: 'at', header: 'When', cell: (s) => <span className="num text-muted-foreground">{clock(s.at)}</span>, width: '190px' },
          { key: 'who', header: 'Who', cell: (s) => (s.user_id ? <span className="num">{s.user_id}</span> : <span className="text-faint">not signed in</span>) },
          { key: 'page', header: 'Page', cell: (s) => <span className="num truncate text-muted-foreground">{pathOf(s.url)}</span> },
          { key: 'n', header: { clicks: 'Clicks', requests: 'Requests', times: 'Times' }[data.counted], align: 'right', cell: (s) => <span className="num">{s.n}</span>, sort: (s) => s.n, width: '100px' },
          {
            key: 'watch',
            header: '',
            width: '90px',
            cell: (s) => (
              <Link to="/replays/$id" params={{ id: s.session_id }} search={{ at: s.at }} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] text-muted-foreground hover:text-foreground">
                <Play className="size-3" /> Watch
              </Link>
            ),
          },
        ]}
      />
    </Panel>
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
