import { Link } from '@tanstack/react-router'
import { Empty } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { Search } from '@/components/icons'

/** Any console address no page answers: an old bookmark, a mistyped link. */
export function NotFound() {
  return (
    <>
      <PageBar title="Not found" />
      <div className="p-4">
        <Empty icon={<Search className="size-5" />} title="Nothing lives at this address">
          <p>It may have moved, or the link was cut short. Search finds services, traces and dashboards by name (⌘K).</p>
          <Link to="/overview" className="mt-3 inline-flex h-7 items-center rounded-md border px-2.5 text-[12px] text-foreground hover:bg-secondary">
            Go to the overview
          </Link>
        </Empty>
      </div>
    </>
  )
}
