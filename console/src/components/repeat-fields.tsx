// How often a window comes round (once, every day, every week) and an optional last day: for alert silence
// windows and status page maintenance. The server repeats it in UTC from the first window.
import { Field, Segmented } from '@/components/kit'
import { Input } from '@/components/ui/input'
import { fromField } from '@/lib/display'
import { iso } from '@/lib/time'

export type RepeatValue = { repeat: 'none' | 'daily' | 'weekly'; until: string }

/** The body for the server: the last day, to its end where the person is, as the time no occurrence starts after. */
export const repeatBody = (r: RepeatValue) => ({ repeat: r.repeat, until: r.repeat !== 'none' && r.until ? iso(fromField(`${r.until}T23:59`)) : null })

/** "every week" for a window that repeats, as lists show it. */
export const everyText = (repeat?: string) => (repeat === 'weekly' ? 'every week' : repeat === 'daily' ? 'every day' : '')

export function RepeatFields({ value, onChange }: { value: RepeatValue; onChange: (v: RepeatValue) => void }) {
  const again = value.repeat !== 'none'
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Repeats" hint={again && `At the same time in UTC. Each one has to be shorter than a ${value.repeat === 'daily' ? 'day' : 'week'}.`}>
        <span className="flex h-9 items-center">
          <Segmented label="Repeats" value={value.repeat} onChange={(repeat) => onChange({ ...value, repeat })} options={[{ value: 'none', label: 'Once' }, { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }]} />
        </span>
      </Field>
      {again && (
        <Field label="Last day" hint="Leave it empty to go on until you cancel it.">
          <Input type="date" aria-label="Last day" value={value.until} onChange={(e) => onChange({ ...value, until: e.target.value })} />
        </Field>
      )}
    </div>
  )
}
