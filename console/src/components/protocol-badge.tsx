import type { SpanProtocol } from '@/lib/protocol'
import { PROTOCOL_COLOR } from '@/lib/protocol'
import { cn } from '@/lib/utils'

/** A small pill naming what a span spoke: gRPC, Kafka, MongoDB... Event-driven ones are dashed, as on the map. */
export function ProtocolBadge({ protocol, label, detail, className }: { protocol: SpanProtocol; label: string; detail?: string; className?: string }) {
  const color = PROTOCOL_COLOR[protocol]
  return (
    <span
      title={detail ? `${label}: ${detail}` : label}
      className={cn('num inline-flex shrink-0 items-center rounded-full border px-1.5 text-[10px] leading-[15px]', protocol === 'messaging' && 'border-dashed', className)}
      style={{ color: protocol === 'http' ? 'var(--muted-foreground)' : color, borderColor: `color-mix(in oklab, ${color} 45%, transparent)` }}
    >
      {label}
    </span>
  )
}
