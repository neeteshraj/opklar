import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ErrorBox, Loading, Panel } from '@/components/kit'
import { CodeBlock } from '@/components/setup'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'
import { cn } from '@/lib/utils'

type Retention = { traces: number; logs: number; exceptions: number; metrics: number; events: number | null }
type Settings = { retention: Retention; cold_after: number | null; tiered: boolean; can_edit: boolean }

const KINDS: { key: keyof Retention; label: string; text: string }[] = [
  { key: 'traces', label: 'Traces', text: 'Every span. Service charts keep their per-minute history as long as traces or metrics, whichever is longer.' },
  { key: 'logs', label: 'Logs', text: 'Every log line.' },
  { key: 'exceptions', label: 'Exceptions', text: 'Each occurrence; the groups and their status stay.' },
  { key: 'metrics', label: 'Metrics', text: 'Every metric point.' },
  { key: 'events', label: 'Product events', text: 'Funnels, retention and people read these; small, and usually kept for good.' },
]
const STEPS = [7, 15, 30, 90, 180, 365, 730]
const words = (d: number) => (d % 365 === 0 ? `${d / 365} ${d === 365 ? 'year' : 'years'}` : `${d} days`)

const STORAGE = `<!-- /etc/clickhouse-server/config.d/oriel-storage.xml -->
<clickhouse>
  <storage_configuration>
    <disks>
      <cold>
        <type>s3</type>
        <endpoint>https://s3.eu-west-1.amazonaws.com/your-bucket/oriel/</endpoint>
        <access_key_id>…</access_key_id>
        <secret_access_key>…</secret_access_key>
      </cold>
    </disks>
    <policies>
      <oriel_tiered>
        <volumes>
          <hot><disk>default</disk></hot>
          <cold><disk>cold</disk></cold>
        </volumes>
      </oriel_tiered>
    </policies>
  </storage_configuration>
</clickhouse>`

/** How long this server keeps each kind of data, and when older data moves to object storage. */
export function RetentionSettings() {
  const { data, error, isLoading } = useApi<Settings>('/v1/server/retention')
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<{ retention: Retention; cold_after: number | null } | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (data) setDraft({ retention: data.retention, cold_after: data.cold_after })
  }, [data])
  if (isLoading || !draft || !data) return <Loading rows={6} />
  const edit = data.can_edit
  const changed = JSON.stringify(draft) !== JSON.stringify({ retention: data.retention, cold_after: data.cold_after })
  const set = (k: keyof Retention, v: number | null) => setDraft({ ...draft, retention: { ...draft.retention, [k]: v } })

  return (
    <div className="grid gap-3">
      <ErrorBox error={error} />
      {!edit && <p className="rounded-md border bg-card px-3 py-2 text-[12.5px] text-muted-foreground">These apply to every project on this server, so only its owner (the first account) can change them.</p>}
      <Panel title="How long data is kept" bodyClassName="divide-y">
        {KINDS.map((k) => {
          const v = draft.retention[k.key]
          return (
            <div key={k.key} className="grid gap-3 px-4 py-4 md:grid-cols-[220px_minmax(0,1fr)]">
              <div className="grid content-start gap-1">
                <span className="text-[13px] font-medium">{k.label}</span>
                <span className="text-[12px] text-muted-foreground">{k.text}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {k.key === 'events' && <Step on={v === null} disabled={!edit} onClick={() => set('events', null)}>Until deleted</Step>}
                {STEPS.map((d) => (
                  <Step key={d} on={v === d} disabled={!edit} onClick={() => set(k.key, d)}>{words(d)}</Step>
                ))}
                <label className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <Input type="number" min={1} max={3650} disabled={!edit} value={v ?? ''} placeholder="days" onChange={(e) => set(k.key, e.target.value ? Math.max(1, Math.min(3650, Number(e.target.value))) : k.key === 'events' ? null : 1)} className="h-8 w-20 text-[12.5px]" aria-label={`${k.label}, days`} />
                  days
                </label>
              </div>
            </div>
          )
        })}
      </Panel>

      <Panel title="Object storage for older data" bodyClassName="grid gap-3 p-4">
        <p className="max-w-3xl text-[12.5px] text-muted-foreground">
          Keep a long history without a large disk: ClickHouse moves data older than the days you choose to an S3-compatible bucket (AWS S3, MinIO, RustFS, Cloudflare R2, Backblaze B2…) and still queries it, a little slower. Product events stay on the main disk.
        </p>
        {data.tiered ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Step on={draft.cold_after === null} disabled={!edit} onClick={() => setDraft({ ...draft, cold_after: null })}>Off: keep it all on disk</Step>
            {[3, 7, 15, 30, 60].map((d) => (
              <Step key={d} on={draft.cold_after === d} disabled={!edit} onClick={() => setDraft({ ...draft, cold_after: d })}>after {d} days</Step>
            ))}
          </div>
        ) : (
          <>
            <p className="text-[12.5px]">Not set up on this ClickHouse. Add a storage policy named <span className="num">oriel_tiered</span> with a <span className="num">cold</span> volume on your bucket, restart ClickHouse, and the choice appears here:</p>
            <CodeBlock code={STORAGE} />
          </>
        )}
      </Panel>

      {edit && (
        <div className="flex items-center gap-3">
          <Button
            size="sm"
            disabled={!changed || saving}
            onClick={async () => {
              setSaving(true)
              try {
                await api('/v1/server/retention', {}, { method: 'PUT', body: draft })
                await queryClient.invalidateQueries({ queryKey: ['/v1/server/retention'] })
                toast.success('Retention saved: ClickHouse applies it in the background')
              } catch (e) {
                toast.error(e instanceof Error ? e.message : 'Could not save')
              } finally {
                setSaving(false)
              }
            }}
          >
            Save retention
          </Button>
          <span className="text-[12px] text-muted-foreground">Shorter keeps less from now on and deletes what is older; longer keeps new and existing data longer. More days, more disk.</span>
        </div>
      )}
    </div>
  )
}

export function Step({ on, disabled, onClick, children }: { on: boolean; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick} className={cn('inline-flex h-8 items-center rounded-full border px-3 text-[12.5px] transition-colors disabled:cursor-default', on ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground enabled:hover:border-primary/40 enabled:hover:text-foreground')}>
      {children}
    </button>
  )
}
