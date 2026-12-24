import { Link } from '@tanstack/react-router'
import { Empty } from '@/components/kit'
import { PageBar } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Search } from '@/components/icons'

/** Any console address no page answers: an old bookmark, a mistyped link. */
export function NotFound() {
  return (
    <>
      <PageBar title="Not found" />
      <div className="page">
        <Empty icon={<Search />} title="There is no page at this address">
          <p>It may have moved, or the link was cut short. Search finds services, traces and dashboards by name.</p>
          <Button asChild className="mt-4"><Link to="/overview">Go to the overview</Link></Button>
        </Empty>
      </div>
    </>
  )
}
