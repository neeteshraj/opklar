import { Tag } from '@/components/kit'
import type { SpanProtocol } from '@/lib/protocol'

/** What a span spoke, when that is not plain HTTP: gRPC, Kafka, MongoDB... */
export function ProtocolBadge({ label, detail, className }: { protocol: SpanProtocol; label: string; detail?: string; className?: string }) {
  return (
    <span title={detail ? `${label}: ${detail}` : label} className="inline-flex shrink-0">
      <Tag className={className}>{label}</Tag>
    </span>
  )
}
