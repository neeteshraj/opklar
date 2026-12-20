'use client'

import { ArrowRight, Beaker } from 'lucide-react'
import Link from 'next/link'
import { EmptyState, ErrorNotice, PageHeader, Panel } from '@/components/kit'
import { Skeleton } from '@/components/ui/skeleton'
import { type Experiment, useApi } from '@/lib/api'
import { ago, compact } from '@/lib/format'

export default function ExperimentsPage() {
  const { data, error } = useApi<{ experiments: Experiment[] }>('/v1/experiments')
  return (
    <>
      <PageHeader title="Experiments" description="Every experiment people have been exposed to, most recently active first." />
      <ErrorNotice error={error} />
      {data?.experiments.length === 0 ? (
        <Panel>
          <EmptyState icon={<Beaker className="size-5" />} title="No experiments yet">
            When someone sees a variant, send a <code className="font-mono">$exposure</code> event with <code className="font-mono">experiment_id</code> and{' '}
            <code className="font-mono">variant</code>.
          </EmptyState>
        </Panel>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {!data && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-32 rounded-2xl" />)}
          {data?.experiments.map((x, i) => (
            <Link
              key={x.experiment_id}
              href={`/experiments/view/?id=${encodeURIComponent(x.experiment_id)}`}
              className="rise group flex flex-col justify-between gap-6 rounded-2xl border bg-card p-5 shadow-card outline-none transition-all hover:-translate-y-px hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring"
              style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}
            >
              <span className="flex items-start justify-between gap-3">
                <span className="grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground">
                  <Beaker className="size-5" />
                </span>
                <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
              </span>
              <span>
                <span className="block truncate font-mono text-[14px] font-semibold">{x.experiment_id}</span>
                <span className="mt-1 flex items-center gap-3 text-[12px] text-muted-foreground">
                  <span className="tabular">
                    <span className="font-medium text-foreground">{compact(Number(x.visitors))}</span> people
                  </span>
                  <span>·</span>
                  <span>active {ago(x.last_seen)}</span>
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </>
  )
}
