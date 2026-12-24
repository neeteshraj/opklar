// Settings, Data retention: how long this server keeps each kind of data, and when older data moves to object storage.
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { confirmed } from '@/components/confirm'
import { Group, GroupRow, Once } from '@/components/kit'
import { CHANGES, Column, ONE_LINE, OWNER_ONLY, SaveBar, Section } from '@/components/settings-section'
import { CodeBlock } from '@/components/setup'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, useApi } from '@/lib/api'

type Retention = { traces: number; logs: number; exceptions: number; metrics: number; events: number | null }
type Settings = { retention: Retention; cold_after: number | null; tiered: boolean; can_edit: boolean }
type Kind = keyof Retention

const KINDS: { key: Kind; label: string; text: string }[] = [
  { key: 'traces', label: 'Traces', text: 'Every span. The charts of a service go back as far as traces or metrics do.' },
  { key: 'logs', label: 'Logs', text: 'Every log line.' },
  { key: 'exceptions', label: 'Exceptions', text: 'Each time one happened. The groups and whether they are resolved stay.' },
  { key: 'metrics', label: 'Metrics', text: 'Every metric point.' },
  { key: 'events', label: 'Product events', text: 'What funnels, retention and people are made of. Empty keeps them for good.' },
]
const STEPS = [7, 15, 30, 90, 180, 365, 730]
const words = (d: number) => (d % 365 === 0 ? `${d / 365} ${d === 365 ? 'year' : 'years'}` : `${d} ${d === 1 ? 'day' : 'days'}`)
const typed = (v: number | null) => (v === null ? '' : String(v))
/** What someone typed as days; null for nothing, NaN for what cannot be. */
const daysOf = (v: string) => (v === '' ? null : /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 3650 ? Number(v) : Number.NaN)

const STORAGE = `<!-- /etc/clickhouse-server/config.d/opklar-storage.xml -->
<clickhouse>
  <storage_configuration>
    <disks>
      <cold>
        <type>s3</type>
        <endpoint>https://s3.eu-west-1.amazonaws.com/your-bucket/opklar/</endpoint>
        <access_key_id>…</access_key_id>
        <secret_access_key>…</secret_access_key>
      </cold>
    </disks>
    <policies>
      <opklar_tiered>
        <volumes>
          <hot><disk>default</disk></hot>
          <cold><disk>cold</disk></cold>
        </volumes>
      </opklar_tiered>
    </policies>
  </storage_configuration>
</clickhouse>`

export function RetentionSettings() {
  const answer = useApi<Settings>('/v1/server/retention')
  const queryClient = useQueryClient()
  // Kept as typed, so that a field may be empty on the way to another number.
  const [changes, setChanges] = useState<Partial<Record<Kind | 'cold', string>>>({})
  const [help, setHelp] = useState(false)
  const saved = answer.data
  const edit = saved?.can_edit ?? false
  const field = (key: Kind | 'cold') => changes[key] ?? typed(key === 'cold' ? saved!.cold_after : saved!.retention[key])

  const wrong = (key: Kind | 'cold') => {
    const days = daysOf(field(key))
    if (Number.isNaN(days) || (days === null && key !== 'events' && key !== 'cold')) return 'From 1 to 3650 days'
    if (key === 'cold' && days !== null && KINDS.some((k) => k.key !== 'events' && days >= (daysOf(field(k.key)) ?? 0))) return 'Fewer days than each of the first four above, or data is deleted before it moves'
    return ''
  }
  const all: (Kind | 'cold')[] = [...KINDS.map((k) => k.key), ...(saved?.tiered ? ['cold' as const] : [])]
  const changed = !!saved && all.some((k) => field(k) !== typed(k === 'cold' ? saved.cold_after : saved.retention[k]))
  const save = async () => {
    const retention = Object.fromEntries(KINDS.map((k) => [k.key, daysOf(field(k.key))])) as Retention
    const shorter = KINDS.filter((k) => (retention[k.key] ?? Number.POSITIVE_INFINITY) < (saved!.retention[k.key] ?? Number.POSITIVE_INFINITY))
    if (shorter.length && !(await confirmed({
      title: 'Delete what is older?',
      body: `This deletes ${new Intl.ListFormat('en').format(shorter.map((k) => `${k.label.toLowerCase()} older than ${words(retention[k.key]!)}`))}, in every project on this server. They cannot be brought back.`,
      action: 'Save and delete',
    }))) return
    await api('/v1/server/retention', {}, { method: 'PUT', body: { retention, cold_after: daysOf(field('cold')) } })
    await queryClient.invalidateQueries({ queryKey: ['/v1/server/retention'] })
    setChanges({})
  }
  const row = (key: Kind | 'cold', label: string, text: string) => (
    <GroupRow key={key} label={label} className={ONE_LINE} hint={wrong(key) ? <span role="alert" className="text-error">{wrong(key)}</span> : text}>
      {/* The browser's arrow for the list would push the digits out of their column. */}
      <Input form={CHANGES} inputMode="numeric" list="retention-days" disabled={!edit} value={field(key)} onChange={(e) => setChanges({ ...changes, [key]: e.target.value.trim() })} placeholder={key === 'events' ? 'for good' : 'never'} aria-label={`${label}, days`} aria-invalid={!!wrong(key)} className="num w-24 text-right [&::-webkit-calendar-picker-indicator]:hidden!" />
      <span className="w-8 text-muted-foreground">{field(key) && 'days'}</span>
    </GroupRow>
  )

  return (
    <Section
      id="retention"
      state={saved && `Traces are kept ${words(saved.retention.traces)}`}
      lead={`How long this server keeps each kind of data. ${saved && !edit ? OWNER_ONLY : 'More days need more disk.'}`}
    >
      <Column>
        <Once of={[answer]} rows={6}>
          {saved && (
            <>
              <datalist id="retention-days">{STEPS.map((d) => <option key={d} value={d} label={words(d)} />)}</datalist>
              <Group>{KINDS.map((k) => row(k.key, k.label, k.text))}</Group>
              <Group title="Older data on cheaper storage" note="ClickHouse can move older data to an S3-compatible bucket, such as AWS S3, MinIO, RustFS, Cloudflare R2 or Backblaze B2, and still search it there, a little slower. Product events stay on the disk.">
                {saved.tiered ? row('cold', 'Move after', 'Leave it empty to keep everything on the disk.')
                  : <GroupRow label="Not set up on this ClickHouse"><Button size="sm" variant="outline" aria-expanded={help} onClick={() => setHelp(!help)}>How to set it up</Button></GroupRow>}
              </Group>
              {help && (
                <div className="-mt-6 grid gap-3">
                  <p className="text-pretty text-muted-foreground">Give ClickHouse a storage policy named <code className="font-mono text-sm text-foreground">opklar_tiered</code> with a volume <code className="font-mono text-sm text-foreground">cold</code> on your bucket, and restart it. Then you choose the days here.</p>
                  <CodeBlock code={STORAGE} />
                </div>
              )}
              <SaveBar changed={changed} ready={!all.some(wrong)} onUndo={() => setChanges({})} onSave={save} />
            </>
          )}
        </Once>
      </Column>
    </Section>
  )
}
