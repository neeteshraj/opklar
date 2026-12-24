import { CopyButton } from '@/components/kit'
import { cn } from '@/lib/utils'

/** An address to copy, with what it is for. */
export function Endpoint({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-panel py-2.5 pr-2.5 pl-4">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-sm text-muted-foreground">{label}</span>
        <code className={cn('font-mono text-sm', secret ? 'break-all select-all' : 'truncate')} data-secret={secret || undefined}>{value}</code>
      </div>
      <CopyButton value={value} label={label} />
    </div>
  )
}

/** A secret shown once, to copy before it is gone. */
export const Secret = (props: { label: string; value: string }) => <Endpoint {...props} secret />

/** Commands or config to paste, with a copy button. */
export function CodeBlock({ code }: { code: string }) {
  return (
    <div className="flex min-w-0 items-start rounded-xl bg-panel">
      <pre className="scrollbar-thin min-w-0 flex-1 overflow-x-auto p-4 pr-1 font-mono text-sm leading-[1.6]">{code}</pre>
      <div className="p-2"><CopyButton value={code} label="snippet" /></div>
    </div>
  )
}
