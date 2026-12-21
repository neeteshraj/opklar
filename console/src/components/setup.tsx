import { CopyButton } from '@/components/kit'

/** An address to copy, with what it is for. */
export function Endpoint({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 rounded-md border bg-panel p-3">
      <span className="text-[11px] text-faint">{label}</span>
      <span className="flex items-center justify-between gap-2">
        <span className="num truncate text-[13px]">{value}</span>
        <CopyButton value={value} label={label} />
      </span>
    </div>
  )
}

/** A secret shown once, to copy before it is gone. */
export function Secret({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 rounded-md border bg-background p-3">
      <span className="text-[11px] text-faint">{label}</span>
      <span className="flex items-center justify-between gap-2">
        <code className="num text-[12.5px] break-all select-all" data-secret>
          {value}
        </code>
        <CopyButton value={value} label={label} />
      </span>
    </div>
  )
}

/** Commands or config to paste, with a copy button. */
export function CodeBlock({ code }: { code: string }) {
  return (
    <div className="relative min-w-0 rounded-md border bg-background">
      <pre className="num overflow-x-auto p-3 pr-10 text-[12px] leading-[1.6]">{code}</pre>
      <div className="absolute top-2 right-2">
        <CopyButton value={code} label="snippet" />
      </div>
    </div>
  )
}
